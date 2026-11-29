#!/bin/bash
# 每日自检：CDN 上"用户实际拿到的证书" 与 服务器上的最新证书 是否一致
#
# 2026-11-29 新增。起因：2026-10-30 acme.sh 续期成功，但部署到腾讯云 CDN 的钩子
# 因 tccli 凭证缺失失败（日志只有一句 "secretId is invalid"，没人看）。
# CDN 继续用旧证书，2026-11-29 07:59 旧证书到期，图片全站不可用 —— 与 2026-09-29
# 同一类故障：证书签发了，却没真正装到 CDN 上。
#
# 本脚本不看控制台状态，只比两个东西：
#   · 直连 CDN 域名握手拿到的证书（用户实际拿到的）
#   · /etc/letsencrypt/live/<域名>/fullchain.pem（acme.sh 最新签发的）
# 不一致就重新部署一次；部署后再次回读，仍不一致则非 0 退出。

set -uo pipefail

DOMAIN="${1:-img.sevenkitchen.cloud}"
CERT_DIR="/etc/letsencrypt/live/${DOMAIN}"
DEPLOY_SCRIPT="/root/.acme.sh/deploy_to_tencent_cdn.sh"
LOG_FILE="/var/log/tencent-cdn-watchdog.log"
WARN_DAYS=21
RETRY=10
RETRY_INTERVAL=20

exec >> "$LOG_FILE" 2>&1

echo ""
echo "=== $(date '+%F %T %Z') 证书自检 ${DOMAIN} ==="

live_cert() {
    echo | timeout 20 openssl s_client -connect "${DOMAIN}:443" -servername "${DOMAIN}" 2>/dev/null \
        | openssl x509 2>/dev/null
}

fingerprint_of() {
    openssl x509 -noout -fingerprint -sha256 2>/dev/null | sed 's/^[^=]*=//'
}

disk_fingerprint() {
    openssl x509 -in "${CERT_DIR}/fullchain.pem" -noout -fingerprint -sha256 2>/dev/null \
        | sed 's/^[^=]*=//'
}

live_fingerprint() {
    live_cert | fingerprint_of
}

end_date_of() {
    openssl x509 -noout -enddate 2>/dev/null | sed 's/^notAfter=//'
}

if [ ! -f "${CERT_DIR}/fullchain.pem" ]; then
    echo "ERROR: 找不到 ${CERT_DIR}/fullchain.pem"
    exit 1
fi

DISK_FP="$(disk_fingerprint)"
if [ -z "$DISK_FP" ]; then
    echo "ERROR: 读不出 ${CERT_DIR}/fullchain.pem 的指纹"
    exit 1
fi

LIVE_CERT="$(live_cert)"
LIVE_FP="$(printf '%s\n' "$LIVE_CERT" | fingerprint_of)"

echo "服务器证书指纹: ${DISK_FP}"
echo "CDN 实际指纹  : ${LIVE_FP:-<握手失败>}"

if [ -n "$LIVE_CERT" ]; then
    echo "CDN 证书到期  : $(printf '%s\n' "$LIVE_CERT" | end_date_of)"
    if ! printf '%s\n' "$LIVE_CERT" | openssl x509 -noout -checkend $((WARN_DAYS * 86400)) >/dev/null 2>&1; then
        echo "⚠ 注意：CDN 证书剩余不足 ${WARN_DAYS} 天，若 acme.sh 续期后本脚本会自动换证；连续多天出现请检查续期"
    fi
fi

if [ -n "$LIVE_FP" ] && [ "$LIVE_FP" = "$DISK_FP" ]; then
    echo "✓ 一致：CDN 正在使用服务器上的最新证书"
    exit 0
fi

echo "✗ 不一致：CDN 没有用上最新证书，开始重新部署"

if [ ! -x "$DEPLOY_SCRIPT" ]; then
    echo "ERROR: 部署脚本不存在或不可执行: ${DEPLOY_SCRIPT}"
    exit 1
fi

bash "$DEPLOY_SCRIPT" "$DOMAIN"
DEPLOY_RC=$?
echo "部署脚本退出码: ${DEPLOY_RC}（详细日志 /var/log/tencent-cdn-deploy.log）"

for i in $(seq 1 "$RETRY"); do
    sleep "$RETRY_INTERVAL"
    CURRENT_FP="$(live_fingerprint)"
    if [ -n "$CURRENT_FP" ] && [ "$CURRENT_FP" = "$DISK_FP" ]; then
        echo "✓✓ 已修复：第 ${i} 次回读，CDN 证书已与服务器一致"
        exit 0
    fi
    echo "  第 ${i} 次回读：CDN 指纹 = ${CURRENT_FP:-<握手失败>}"
done

echo "✗✗ 自动修复失败：CDN 仍未用上最新证书"
echo "    请人工检查：腾讯云控制台 → CDN → ${DOMAIN} → HTTPS 配置"
exit 1
