/**
 * 企业微信回调验签与 AES-256-CBC 加解密工具（2026-12-20）。
 * 遵循企业微信官方消息加解密协议，供「Setar赛文的食堂」企业微信助手回调使用。
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

export function sha1Sorted(values: string[]): string {
  return createHash('sha1')
    .update(values.filter((v) => v !== undefined && v !== null).sort().join(''))
    .digest('hex');
}

export function verifyWecomSignature(
  token: string,
  timestamp: string,
  nonce: string,
  encryptOrEcho: string,
  signature: string,
): boolean {
  if (!token || !signature) return false;
  const expected = sha1Sorted([token, timestamp, nonce, encryptOrEcho]);
  return expected === signature.trim();
}

export function decodeWecomEncodingAesKey(encodingAesKey: string): Buffer {
  const normalized = (encodingAesKey || '').trim();
  const key = Buffer.from(`${normalized}=`, 'base64');
  if (key.length !== 32) {
    throw new Error('Invalid WeCom EncodingAESKey length');
  }
  return key;
}

function stripPkcs7Padding(input: Buffer): Buffer {
  if (input.length === 0) return input;
  const pad = input[input.length - 1];
  if (pad < 1 || pad > 32 || pad > input.length) {
    throw new Error('Invalid PKCS#7 padding in WeCom payload');
  }
  return input.subarray(0, input.length - pad);
}

function addPkcs7Padding(input: Buffer, blockSize = 32): Buffer {
  const remainder = input.length % blockSize;
  const padLength = blockSize - remainder;
  return Buffer.concat([input, Buffer.alloc(padLength, padLength)]);
}

export function decryptWecomCiphertext(
  encryptedText: string,
  encodingAesKey: string,
  expectedCorpId?: string | null,
): string {
  const aesKey = decodeWecomEncodingAesKey(encodingAesKey);
  const decipher = createDecipheriv(
    'aes-256-cbc',
    aesKey,
    aesKey.subarray(0, 16),
  );
  decipher.setAutoPadding(false);

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedText, 'base64')),
    decipher.final(),
  ]);
  const plain = stripPkcs7Padding(decrypted);
  if (plain.length < 20) {
    throw new Error('WeCom decrypted payload too short');
  }

  const msgLength = plain.readUInt32BE(16);
  const msgStart = 20;
  const msgEnd = msgStart + msgLength;
  if (msgEnd > plain.length) {
    throw new Error('WeCom decrypted message length out of bounds');
  }
  const message = plain.subarray(msgStart, msgEnd).toString('utf8');
  const receiveId = plain.subarray(msgEnd).toString('utf8');

  if (expectedCorpId && receiveId && expectedCorpId !== receiveId) {
    throw new Error('WeCom receiveId mismatch');
  }
  return message;
}

/** 主要用于单元测试与联调自检：构造合规的企业微信密文 */
export function encryptWecomPlaintext(
  plaintext: string,
  encodingAesKey: string,
  corpId: string,
): string {
  const aesKey = decodeWecomEncodingAesKey(encodingAesKey);
  const random = randomBytes(16);
  const msgBuf = Buffer.from(plaintext, 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(msgBuf.length, 0);
  const corpBuf = Buffer.from(corpId || '', 'utf8');
  const padded = addPkcs7Padding(Buffer.concat([random, lenBuf, msgBuf, corpBuf]), 32);

  const cipher = createCipheriv('aes-256-cbc', aesKey, aesKey.subarray(0, 16));
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(padded), cipher.final()]).toString('base64');
}

/** 极简 XML 标签提取（同时支持 CDATA 与纯文本） */
export function extractXmlTag(xml: string, tag: string): string | null {
  if (!xml || !tag) return null;
  const cdataRegex = new RegExp(
    `<${tag}>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*</${tag}>`,
    'i',
  );
  const cdataMatch = cdataRegex.exec(xml);
  if (cdataMatch) return cdataMatch[1];

  const plainRegex = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i');
  const plainMatch = plainRegex.exec(xml);
  return plainMatch ? plainMatch[1].trim() : null;
}
