<template>
  <div
    class="supplement-orders-panel"
    :class="{ 'is-embedded': embedded, 'is-single-drawer': singleOrderMode }"
  >
    <!-- 单笔补剂订单抽屉模式（从订单中心直接打开，去掉列表“套娃”） -->
    <template v-if="singleOrderMode">
      <div class="single-sticky-header">
        <div class="single-title-group">
          <span class="single-order-no">{{ current?.orderNo || '补剂订单' }}</span>
          <el-button
            v-if="current?.orderNo"
            link
            type="primary"
            size="small"
            @click="copyOrderNo(current.orderNo)"
          >
            复制
          </el-button>
          <el-tag
            v-if="current"
            :type="SUPPLEMENT_ORDER_STATUS_TYPES[current.status]"
            size="small"
          >
            {{ SUPPLEMENT_ORDER_STATUS_LABELS[current.status] || current.status }}
          </el-tag>
          <el-tag
            v-if="current?.hasOpenAftersale"
            type="warning"
            size="small"
            effect="plain"
          >
            {{ current.openAftersaleLabel || '售后中' }}
          </el-tag>
          <el-tag
            v-if="current && isRefundProcessing(current)"
            type="warning"
            size="small"
            effect="dark"
          >
            退款处理中 · 到账后自动取消
          </el-tag>
          <el-tag
            v-if="current?.refundStatus === 'SUCCESS'"
            type="danger"
            size="small"
            effect="plain"
          >
            已退款
          </el-tag>
        </div>
        <div class="single-header-actions">
          <el-button size="small" :loading="loading" @click="reloadSingle(false)">
            刷新
          </el-button>
          <el-button size="small" @click="emit('close')">关闭</el-button>
        </div>
      </div>

      <div v-loading="loading" class="single-body">
        <template v-if="current">
          <div class="single-action-bar">
            <el-button
              v-if="isAdmin && current.status === 'PENDING_PAYMENT'"
              type="primary"
              size="small"
              @click="handleConfirmPayment(current)"
            >
              确认收款
            </el-button>
            <el-button
              v-if="current.status === 'PAID'"
              type="primary"
              plain
              size="small"
              @click="openSchedule(current)"
            >
              排期
            </el-button>
            <el-button
              v-if="['PAID', 'PACKING'].includes(current.status)"
              type="primary"
              size="small"
              :disabled="isRefundProcessing(current)"
              @click="openPack(current)"
            >
              分装工单
            </el-button>
            <el-button
              v-if="current.status === 'PACKED'"
              type="primary"
              size="small"
              :disabled="isRefundProcessing(current)"
              @click="openShip(current)"
            >
              发货
            </el-button>
            <el-button
              v-if="current.status === 'SHIPPED'"
              type="success"
              size="small"
              @click="completeOrder(current)"
            >
              完成订单
            </el-button>
            <el-button
              v-if="['PACKED', 'SHIPPED', 'COMPLETED'].includes(current.status)"
              size="small"
              @click="openLabels(current)"
            >
              打印标签
            </el-button>
            <el-button
              v-if="['PENDING_PAYMENT', 'PAID', 'PACKED'].includes(current.status)"
              size="small"
              @click="openAddress(current)"
            >
              改地址
            </el-button>
            <el-button size="small" @click="openSnapshot(current)">快照</el-button>
            <el-button
              v-if="['PAID', 'PACKED'].includes(current.status)"
              size="small"
              @click="handleNotifyDelay(current)"
            >
              延迟通知
            </el-button>
            <el-button
              v-if="!['CANCELLED', 'AFTERSALE'].includes(current.status)"
              type="warning"
              plain
              size="small"
              @click="openAftersale(current)"
            >
              售后
            </el-button>
            <el-button
              v-if="isAdmin && ['PENDING_PAYMENT', 'PAID'].includes(current.status)"
              type="danger"
              plain
              size="small"
              :disabled="isRefundProcessing(current)"
              @click="handleCancel(current)"
            >
              {{ current.status === 'PAID' ? '取消并退款' : '取消' }}
            </el-button>
          </div>

          <el-descriptions :column="2" border size="small" class="single-descriptions">
            <el-descriptions-item label="实付金额" :span="2">
              补剂 ¥{{ current.amountSupplement.toFixed(2) }} + 服务费
              ¥{{ current.amountServiceFee.toFixed(2) }} + 包材
              ¥{{ current.amountPackaging.toFixed(2) }} + 运费
              ¥{{ current.amountShipping.toFixed(2) }} = 实付
              <strong>¥{{ current.amountTotal.toFixed(2) }}</strong>
            </el-descriptions-item>
            <el-descriptions-item
              v-if="isAdmin && (current.supplementCost !== undefined || current.packagingCost !== undefined)"
              label="内部成本（仅管理员）"
              :span="2"
            >
              <div>
                补剂成本 ¥{{ (current.supplementCost ?? 0).toFixed(2) }} + 真实包材成本
                <strong>¥{{ (current.packagingCost ?? 0).toFixed(2) }}</strong>
                <span v-if="current.packagingCostBreakdown" class="muted">
                  （内包装 ¥{{ current.packagingCostBreakdown.innerCost.toFixed(2) }} + 外包装 ¥{{ current.packagingCostBreakdown.outerCost.toFixed(2) }}）
                </span>
              </div>
              <div
                v-if="current.packagingCostBreakdown?.items?.length"
                class="muted"
                style="margin-top: 4px; font-size: 12px; line-height: 1.6"
              >
                <span
                  v-for="(pkg, idx) in current.packagingCostBreakdown.items"
                  :key="`${pkg.role}-${pkg.ingredientId}-${idx}`"
                  style="margin-right: 10px"
                >
                  {{ pkg.name }} × {{ pkg.quantity }} = ¥{{ pkg.cost.toFixed(2) }}
                </span>
              </div>
            </el-descriptions-item>
            <el-descriptions-item label="狗狗 / 来源" :span="2">
              {{ current.dogName || '—' }}
              <span v-if="current.recipeName" class="muted"> · {{ current.recipeName }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="分装袋数">
              {{ current.bagCount }} 袋
            </el-descriptions-item>
            <el-descriptions-item label="分装日">
              {{ current.packingDate || '—' }}
            </el-descriptions-item>
            <el-descriptions-item label="支付方式">
              {{ formatPaymentMethod(current.paymentMethod) }}
            </el-descriptions-item>
            <el-descriptions-item label="下单时间">
              {{ formatTime(current.createdAt) }}
            </el-descriptions-item>
            <el-descriptions-item label="收货信息" :span="2">
              <div>{{ current.receiverName }} {{ current.receiverPhone }}</div>
              <div class="muted">{{ current.receiverRegion }}{{ current.receiverDetail }}</div>
            </el-descriptions-item>
            <el-descriptions-item label="运费说明" :span="2">
              {{ current.shippingDescription || '—' }}
            </el-descriptions-item>
            <el-descriptions-item label="快递信息" :span="2">
              {{ current.trackingNumber || '—' }} {{ current.carrierCode || '' }}
            </el-descriptions-item>
            <el-descriptions-item v-if="current.hasOpenAftersale" label="进行中售后" :span="2">
              <el-tag type="warning" size="small">{{ current.openAftersaleLabel || '售后中' }}</el-tag>
            </el-descriptions-item>
            <el-descriptions-item v-if="current.aftersaleType" label="旧售后" :span="2">
              {{ current.aftersaleType === 'REFUND' ? '退款' : '免费补发' }} ·
              {{ current.aftersaleReason }}
            </el-descriptions-item>
            <el-descriptions-item v-if="current.refundStatus" label="退款状态" :span="2">
              {{ REFUND_STATUS_LABELS[current.refundStatus] || current.refundStatus }}
              <template v-if="current.refundAmount">
                · ¥{{ current.refundAmount.toFixed(2) }}
              </template>
              <template v-if="current.refundedAt">
                · {{ formatTime(current.refundedAt) }}
              </template>
            </el-descriptions-item>
            <el-descriptions-item v-if="current.reshipFromOrderNo" label="补发来源" :span="2">
              原单 {{ current.reshipFromOrderNo }}
            </el-descriptions-item>
            <el-descriptions-item v-if="current.remark" label="备注" :span="2">
              {{ current.remark }}
            </el-descriptions-item>
          </el-descriptions>

          <div class="single-section-title">补剂分装明细（共 {{ current.items.length }} 项）</div>
          <el-table :data="current.items" border size="small" class="pack-table">
            <el-table-column prop="name" label="补剂" min-width="140" />
            <el-table-column label="分装量" width="100" align="center">
              <template #default="{ row }">{{ row.packedAmount }}{{ row.unit }}</template>
            </el-table-column>
            <el-table-column label="售价" width="85" align="right">
              <template #default="{ row }">¥{{ row.price.toFixed(2) }}</template>
            </el-table-column>
            <el-table-column label="批号" width="110">
              <template #default="{ row }">{{ row.batchNo || '—' }}</template>
            </el-table-column>
            <el-table-column label="标签效期" width="110">
              <template #default="{ row }">
                {{ row.packedExpiryDate ? row.packedExpiryDate.slice(0, 10) : '—' }}
              </template>
            </el-table-column>
          </el-table>
        </template>
        <el-empty v-else-if="!loading" description="未找到该补剂订单" />
      </div>
    </template>

    <template v-else>
    <div class="page-header">
      <div>
        <!-- 嵌入「订单管理」的标签页时，外层标签已经写了「补剂订单」，再放大标题就是重复信息 -->
        <h2 v-if="!embedded">补剂订单</h2>
        <p class="page-desc">
          补剂是<strong>独立发货</strong>的：确认收款 → 分装（填原瓶到期日，系统自动算标签效期）→ 填快递单号发货。
        </p>
      </div>
      <el-button :loading="loading" @click="loadAll">刷新</el-button>
    </div>

    <el-tabs v-model="activeStatus" @tab-change="loadOrders">
      <el-tab-pane
        v-for="tab in statusTabs"
        :key="tab.value"
        :name="tab.value"
      >
        <template #label>
          <span>
            {{ tab.label }}
            <el-badge
              v-if="counts[tab.value]"
              :value="counts[tab.value]"
              type="primary"
              class="tab-badge"
            />
          </span>
        </template>
      </el-tab-pane>
    </el-tabs>

    <el-card shadow="never">
      <div class="toolbar">
        <el-input
          v-model="keyword"
          placeholder="订单号 / 收件人 / 手机号"
          clearable
          style="width: 260px"
          @keyup.enter="loadOrders"
          @clear="loadOrders"
        />
        <el-button type="primary" @click="loadOrders">查询</el-button>
        <span class="toolbar-tip">共 {{ total }} 单</span>
      </div>

      <el-table :data="orders" v-loading="loading" border stripe size="small">
        <el-table-column prop="orderNo" label="订单号" width="160" />
        <el-table-column label="状态" width="130" align="center">
          <template #default="{ row }">
            <div class="status-cell">
              <el-tag :type="SUPPLEMENT_ORDER_STATUS_TYPES[row.status]" size="small">
                {{ SUPPLEMENT_ORDER_STATUS_LABELS[row.status] || row.status }}
              </el-tag>
              <!-- 新售后不改订单 status：有未完结售后单时单独挂一个「售后中/退款中」 -->
              <el-tag
                v-if="row.hasOpenAftersale"
                type="warning"
                size="small"
                effect="plain"
              >
                {{ row.openAftersaleLabel || '售后中' }}
              </el-tag>
              <el-tag
                v-if="isRefundProcessing(row)"
                type="warning"
                size="small"
                effect="dark"
              >
                退款处理中
              </el-tag>
              <!-- 已发货订单退款成功后，履约状态仍是已发货，这里补一个「已退款」 -->
              <el-tag
                v-if="row.refundStatus === 'SUCCESS'"
                type="success"
                size="small"
                effect="plain"
              >
                已退款
              </el-tag>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="补剂" min-width="220">
          <template #default="{ row }">
            <div v-for="item in row.items" :key="item.id" class="item-line">
              {{ item.name }}
              <span class="muted">{{ item.packedAmount }}{{ item.unit }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="袋数" width="70" align="center">
          <template #default="{ row }">{{ row.bagCount }}</template>
        </el-table-column>
        <el-table-column label="实付" width="90" align="right">
          <template #default="{ row }">{{ row.amountTotal.toFixed(2) }}</template>
        </el-table-column>
        <el-table-column label="收件人" min-width="180">
          <template #default="{ row }">
            <div>{{ row.receiverName }} {{ row.receiverPhone }}</div>
            <div class="muted">{{ row.receiverRegion }}{{ row.receiverDetail }}</div>
          </template>
        </el-table-column>
        <el-table-column label="来源" min-width="150">
          <template #default="{ row }">
            <div class="muted">{{ row.recipeName || '—' }}</div>
            <div class="muted">{{ row.dogName || '' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="下单时间" width="150">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="230" fixed="right">
          <template #default="{ row }">
            <el-button
              v-if="isAdmin && row.status === 'PENDING_PAYMENT'"
              link
              type="primary"
              size="small"
              @click="handleConfirmPayment(row)"
            >
              确认收款
            </el-button>
            <el-button
              v-if="row.status === 'PAID'"
              link
              type="primary"
              size="small"
              @click="openSchedule(row)"
            >
              排期
            </el-button>
            <el-button
              v-if="['PAID', 'PACKING'].includes(row.status)"
              link
              type="primary"
              size="small"
              :disabled="isRefundProcessing(row)"
              @click="openPack(row)"
            >
              分装工单
            </el-button>
            <el-button
              v-if="['PENDING_PAYMENT', 'PAID', 'PACKED'].includes(row.status)"
              link
              type="primary"
              size="small"
              @click="openAddress(row)"
            >
              改地址
            </el-button>
            <el-button
              v-if="row.status === 'PACKED'"
              link
              type="primary"
              size="small"
              :disabled="isRefundProcessing(row)"
              @click="openShip(row)"
            >
              发货
            </el-button>
            <el-button
              v-if="row.status === 'SHIPPED'"
              link
              type="primary"
              size="small"
              @click="completeOrder(row)"
            >
              完成
            </el-button>
            <el-button
              v-if="['PACKED', 'SHIPPED', 'COMPLETED'].includes(row.status)"
              link
              type="primary"
              size="small"
              @click="openLabels(row)"
            >
              打印标签
            </el-button>
            <el-button link size="small" @click="openSnapshot(row)">快照</el-button>
            <el-button link size="small" @click="openDetail(row)">详情</el-button>
            <el-button
              v-if="isAdmin && ['PENDING_PAYMENT', 'PAID'].includes(row.status)"
              link
              type="danger"
              size="small"
              :disabled="isRefundProcessing(row)"
              @click="handleCancel(row)"
            >
              {{ row.status === 'PAID' ? '取消并退款' : '取消' }}
            </el-button>
            <el-button
              v-if="['PAID', 'PACKED'].includes(row.status)"
              link
              type="info"
              size="small"
              @click="handleNotifyDelay(row)"
            >
              延迟通知
            </el-button>
            <el-button
              v-if="!['CANCELLED', 'AFTERSALE'].includes(row.status)"
              link
              type="warning"
              size="small"
              @click="openAftersale(row)"
            >
              售后
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <el-pagination
        class="pager"
        layout="total, prev, pager, next"
        :total="total"
        :page-size="pageSize"
        :current-page="page"
        @current-change="onPageChange"
      />
    </el-card>
    </template>

    <!-- 制作单快照 -->
    <el-dialog v-model="snapshotVisible" title="制作单快照" width="680px">
      <el-alert
        v-if="snapshotData?.legacy"
        type="info"
        :closable="false"
        show-icon
        title="这张订单是旧单，没有冻结快照；只能看实时数据。"
      />
      <pre v-else class="snapshot-json">{{ formatSnapshot(snapshotData?.snapshot) }}</pre>
    </el-dialog>

    <!-- 管理员代改地址 -->
    <el-dialog v-model="addressVisible" title="管理员代改收货地址" width="520px">
      <el-alert
        v-if="current?.status === 'PACKED'"
        type="warning"
        :closable="false"
        show-icon
        title="订单已分装：改地址后必须重新打印面单。"
        class="address-alert"
      />
      <el-form label-width="90px">
        <el-form-item label="收件人"><el-input v-model="addressForm.recipientName" /></el-form-item>
        <el-form-item label="手机号"><el-input v-model="addressForm.phone" /></el-form-item>
        <el-form-item label="省 / 市">
          <el-input v-model="addressForm.province" placeholder="省" style="width: 46%" />
          <el-input v-model="addressForm.city" placeholder="市" style="width: 46%; margin-left: 8px" />
        </el-form-item>
        <el-form-item label="区 / 县"><el-input v-model="addressForm.district" /></el-form-item>
        <el-form-item label="详细地址"><el-input v-model="addressForm.detail" type="textarea" :rows="2" /></el-form-item>
        <el-form-item label="原因"><el-input v-model="addressForm.reason" maxlength="500" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="addressVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitAddress">保存</el-button>
      </template>
    </el-dialog>

    <!-- 排期 -->
    <el-dialog v-model="scheduleVisible" title="设置分装日" width="460px">
      <el-form label-width="100px">
        <el-form-item label="分装日">
          <el-date-picker
            v-model="scheduleForm.packingDate"
            type="date"
            value-format="YYYY-MM-DD"
            placeholder="选择营业日"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="允许超排">
          <el-switch v-model="scheduleForm.allowOverbook" />
          <div class="muted">超过每日产能时需说明原因，会写入审计事件。</div>
        </el-form-item>
        <el-form-item v-if="scheduleForm.allowOverbook" label="超排原因">
          <el-input v-model="scheduleForm.reason" maxlength="200" placeholder="必填" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="scheduleVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitSchedule">保存</el-button>
      </template>
    </el-dialog>

    <!-- 分装工单 -->
    <el-drawer v-model="packVisible" title="分装工单" size="760px">
      <template v-if="current">
        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="订单号">{{ current.orderNo }}</el-descriptions-item>
          <el-descriptions-item label="袋数">{{ current.bagCount }} 袋</el-descriptions-item>
          <el-descriptions-item label="收件人">
            {{ current.receiverName }} {{ current.receiverPhone }}
          </el-descriptions-item>
          <el-descriptions-item label="地址">
            {{ current.receiverRegion }}{{ current.receiverDetail }}
          </el-descriptions-item>
        </el-descriptions>

        <el-alert
          type="info"
          :closable="false"
          show-icon
          class="pack-tip"
          title="标签效期 = min(原瓶到期日, 分装日 + 该形态的效期系数)。粉剂 6 个月，片剂/胶囊 9 个月。"
        />

        <el-table :data="packRows" border size="small" class="pack-table">
          <el-table-column label="补剂" min-width="130">
            <template #default="{ row }">
              <div>{{ row.name }}</div>
              <div class="muted">{{ formatForm(row.physicalForm) }}</div>
            </template>
          </el-table-column>
          <el-table-column label="分装量" width="100" align="center">
            <template #default="{ row }">
              <strong>{{ row.packedAmount }}{{ row.unit }}</strong>
            </template>
          </el-table-column>
          <el-table-column label="批号（可选）" width="140">
            <template #default="{ row }">
              <el-input v-model="row.batchNo" size="small" placeholder="可留空" />
            </template>
          </el-table-column>
          <el-table-column label="原瓶到期日" width="160">
            <template #default="{ row }">
              <el-date-picker
                v-model="row.sourceExpiryDate"
                type="date"
                size="small"
                value-format="YYYY-MM-DD"
                placeholder="选择日期"
                style="width: 100%"
              />
            </template>
          </el-table-column>
          <el-table-column label="标签效期" width="120" align="center">
            <template #default="{ row }">
              <strong :class="{ warn: !row.sourceExpiryDate }">
                {{ previewPackedExpiry(row.sourceExpiryDate, row.shelfLifeMonths) }}
              </strong>
            </template>
          </el-table-column>
        </el-table>

        <div class="pack-force">
          <el-checkbox v-model="forcePack">缺料强制分装（仅管理员，会留痕）</el-checkbox>
          <el-input
            v-if="forcePack"
            v-model="forceReason"
            maxlength="500"
            placeholder="必填：缺料/差异原因"
            style="margin-top: 8px"
          />
        </div>

        <div class="pack-actions">
          <el-button type="primary" :loading="submitting" @click="submitPack">
            完成分装（{{ packRows.filter((r) => r.sourceExpiryDate).length }}/{{ packRows.length }}）
          </el-button>
        </div>
      </template>
    </el-drawer>

    <!-- 发货 -->
    <el-dialog v-model="shipVisible" title="填写快递单号" width="460px">
      <el-form label-width="90px">
        <el-form-item label="快递单号">
          <el-input v-model="shipForm.trackingNumber" placeholder="必填" />
        </el-form-item>
        <el-form-item label="快递公司">
          <el-select v-model="shipForm.carrierCode" placeholder="可选" clearable style="width: 100%">
            <el-option label="圆通 YTO" value="YTO" />
            <el-option label="中通 ZTO" value="ZTO" />
            <el-option label="申通 STO" value="STO" />
            <el-option label="韵达 YD" value="YD" />
            <el-option label="邮政 EMS" value="EMS" />
            <el-option label="顺丰 SF" value="SF" />
          </el-select>
        </el-form-item>
        <el-form-item label="6号箱数量">
          <el-input-number v-model="shipForm.shippingBoxCount" :min="0" :max="10" :precision="0" style="width: 140px" />
          <div style="margin-top: 4px; font-size: 12px; color: #909399; line-height: 1.4;">
            默认 1 箱（每箱扣 6 号泡沫箱×1 + 冰袋×2，不套保温袋）；若多单合寄可改 0
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="shipVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitShip">确认发货</el-button>
      </template>
    </el-dialog>

    <!-- 售后 -->
    <el-dialog v-model="aftersaleVisible" title="登记售后" width="460px">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="缺货 / 发错 / 破损 / 量不对，一律无理由退款或免费补发"
        class="pack-tip"
      />
      <el-form label-width="90px">
        <el-form-item label="处理方式">
          <el-radio-group v-model="aftersaleForm.type">
            <el-radio label="REFUND">线上退款（微信原路退回）</el-radio>
            <el-radio label="RESHIP">免费补发</el-radio>
            <el-radio label="RECORD_ONLY">仅登记（线下处理）</el-radio>
          </el-radio-group>
          <div class="form-tip block">
            <template v-if="aftersaleForm.type === 'REFUND'">
              直接调用微信退款，需要后台「支付配置」已开启线上退款。
              非微信支付的订单请改用「仅登记」，到微信商户后台手工退款。
            </template>
            <template v-else-if="aftersaleForm.type === 'RESHIP'">
              会按原单原样生成一张 0 元补发单，直接进入待分装，原单标记为售后中。
            </template>
            <template v-else>
              只把订单标记为售后中并留痕，资金动作由你线下处理。
            </template>
          </div>
        </el-form-item>
        <el-form-item label="退款金额" v-if="aftersaleForm.type === 'REFUND'">
          <el-input-number
            v-model="aftersaleForm.amount"
            :min="0.01"
            :precision="2"
            :step="1"
            style="width: 200px"
          />
          <span class="form-tip">元。留空或等于订单金额即全额退款</span>
        </el-form-item>
        <el-form-item label="原因">
          <el-input
            v-model="aftersaleForm.reason"
            type="textarea"
            :rows="3"
            maxlength="200"
            show-word-limit
            placeholder="例如：破损"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="aftersaleVisible = false">取消</el-button>
        <el-button type="warning" :loading="submitting" @click="submitAftersale">
          {{ aftersaleForm.type === 'REFUND' ? '确认退款' : aftersaleForm.type === 'RESHIP' ? '生成补发单' : '登记售后' }}
        </el-button>
      </template>
    </el-dialog>

    <!-- 详情 -->
    <el-drawer v-model="detailVisible" title="订单详情" size="620px">
      <template v-if="current">
        <el-descriptions :column="1" border size="small">
          <el-descriptions-item label="订单号">{{ current.orderNo }}</el-descriptions-item>
          <el-descriptions-item label="状态">
            {{ SUPPLEMENT_ORDER_STATUS_LABELS[current.status] || current.status }}
          </el-descriptions-item>
          <el-descriptions-item label="金额">
            补剂 {{ current.amountSupplement.toFixed(2) }} + 服务费
            {{ current.amountServiceFee.toFixed(2) }} + 包材
            {{ current.amountPackaging.toFixed(2) }} + 运费
            {{ current.amountShipping.toFixed(2) }} = 实付
            <strong>{{ current.amountTotal.toFixed(2) }} 元</strong>
          </el-descriptions-item>
          <el-descriptions-item
            v-if="isAdmin && (current.supplementCost !== undefined || current.packagingCost !== undefined)"
            label="内部成本"
          >
            <div>
              补剂成本 ¥{{ (current.supplementCost ?? 0).toFixed(2) }} + 真实包材成本
              <strong>¥{{ (current.packagingCost ?? 0).toFixed(2) }}</strong>
              <span v-if="current.packagingCostBreakdown" class="muted">
                （内 ¥{{ current.packagingCostBreakdown.innerCost.toFixed(2) }} + 外 ¥{{ current.packagingCostBreakdown.outerCost.toFixed(2) }}）
              </span>
            </div>
            <div
              v-if="current.packagingCostBreakdown?.items?.length"
              class="muted"
              style="margin-top: 4px; font-size: 12px; line-height: 1.6"
            >
              <span
                v-for="(pkg, idx) in current.packagingCostBreakdown.items"
                :key="`${pkg.role}-${pkg.ingredientId}-${idx}`"
                style="margin-right: 10px"
              >
                {{ pkg.name }} × {{ pkg.quantity }} = ¥{{ pkg.cost.toFixed(2) }}
              </span>
            </div>
          </el-descriptions-item>
          <el-descriptions-item label="运费说明">
            {{ current.shippingDescription || '—' }}
          </el-descriptions-item>
          <el-descriptions-item label="收货信息">
            {{ current.receiverName }} {{ current.receiverPhone }}<br />
            {{ current.receiverRegion }}{{ current.receiverDetail }}
          </el-descriptions-item>
          <el-descriptions-item label="快递">
            {{ current.trackingNumber || '—' }} {{ current.carrierCode || '' }}
          </el-descriptions-item>
          <el-descriptions-item label="支付方式">
            {{ formatPaymentMethod(current.paymentMethod) }}
          </el-descriptions-item>
          <el-descriptions-item v-if="current.hasOpenAftersale" label="售后">
            <el-tag type="warning" size="small">{{ current.openAftersaleLabel || '售后中' }}</el-tag>
          </el-descriptions-item>
          <el-descriptions-item v-if="current.aftersaleType" label="旧售后">
            {{ current.aftersaleType === 'REFUND' ? '退款' : '免费补发' }} ·
            {{ current.aftersaleReason }}
          </el-descriptions-item>
          <el-descriptions-item v-if="current.refundStatus" label="退款状态">
            {{ REFUND_STATUS_LABELS[current.refundStatus] || current.refundStatus }}
            <template v-if="current.refundAmount">
              · ¥{{ current.refundAmount.toFixed(2) }}
            </template>
            <template v-if="current.refundedAt">
              · {{ formatTime(current.refundedAt) }}
            </template>
          </el-descriptions-item>
          <el-descriptions-item v-if="current.reshipFromOrderNo" label="补发来源">
            原单 {{ current.reshipFromOrderNo }}
          </el-descriptions-item>
          <el-descriptions-item v-if="current.remark" label="备注">
            {{ current.remark }}
          </el-descriptions-item>
        </el-descriptions>

        <el-table :data="current.items" border size="small" class="pack-table">
          <el-table-column prop="name" label="补剂" min-width="120" />
          <el-table-column label="分装量" width="100" align="center">
            <template #default="{ row }">{{ row.packedAmount }}{{ row.unit }}</template>
          </el-table-column>
          <el-table-column label="售价" width="80" align="right">
            <template #default="{ row }">{{ row.price.toFixed(2) }}</template>
          </el-table-column>
          <el-table-column label="批号" width="120">
            <template #default="{ row }">{{ row.batchNo || '—' }}</template>
          </el-table-column>
          <el-table-column label="标签效期" width="120">
            <template #default="{ row }">
              {{ row.packedExpiryDate ? row.packedExpiryDate.slice(0, 10) : '—' }}
            </template>
          </el-table-column>
        </el-table>
      </template>
    </el-drawer>

    <!-- 确认收款弹窗（4A：记录线下收款渠道与入账账户） -->
    <el-dialog
      v-model="confirmPaymentVisible"
      title="确认收款（线下）"
      width="460px"
      :close-on-click-modal="false"
    >
      <el-alert
        v-if="confirmPaymentTarget"
        :title="`确认已收到「${confirmPaymentTarget.orderNo}」的 ¥${confirmPaymentTarget.amountTotal.toFixed(2)}？确认后即可开始分装。`"
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 14px"
      />
      <el-form label-width="90px">
        <el-form-item label="收款渠道" required>
          <el-select v-model="confirmPaymentForm.paymentMethod" style="width: 100%">
            <el-option
              v-for="opt in OFFLINE_PAYMENT_CHANNEL_OPTIONS"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="入账账户" required>
          <el-select v-model="confirmPaymentForm.payerAccount" style="width: 100%">
            <el-option
              v-for="acc in FINANCE_ACCOUNTS"
              :key="acc.code"
              :label="acc.label"
              :value="acc.code"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="收款备注">
          <el-input
            v-model="confirmPaymentForm.note"
            maxlength="64"
            placeholder="可选，例如转账流水号"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="confirmPaymentVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="submitting"
          @click="submitConfirmPayment"
        >
          确认收款
        </el-button>
      </template>
    </el-dialog>

    <!-- 统一取消弹窗（方案 A，支持四场景与 PAID 线下退款联动取消） -->
    <CancelDialog
      v-model="cancelDialogVisible"
      :order-id="cancelTarget?.orderNo"
      :preview="cancelPreview"
      :order-meta="cancelOrderMeta"
      :submitting="cancelSubmitting"
      @submit="submitCancelOrder"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  REFUND_STATUS_LABELS,
  SUPPLEMENT_ORDER_STATUS_LABELS,
  SUPPLEMENT_ORDER_STATUS_TYPES,
  PHYSICAL_FORM_LABELS,
  previewPackedExpiry,
  supplementOrderApi,
  type IngredientPhysicalFormCode,
  type SupplementOrder,
} from '@/api/supplementShop';
import type { AdminCancelPreview, AdminCancelRequest } from '@/api/orders';
import CancelDialog, { type CancelDialogOrderMeta } from '@/views/Orders/components/CancelDialog.vue';
import {
  DEFAULT_FINANCE_ACCOUNT,
  FINANCE_ACCOUNTS,
  OFFLINE_PAYMENT_CHANNEL_OPTIONS,
  type OfflinePaymentChannel,
} from '@/constants/financeAccounts';
import { useIsAdmin } from '@/composables/useAdminRole';

const isAdmin = useIsAdmin();

interface PackRow {
  itemId: string;
  name: string;
  unit: string;
  packedAmount: number;
  physicalForm: IngredientPhysicalFormCode | null;
  shelfLifeMonths: number;
  batchNo: string;
  sourceExpiryDate: string;
}

/**
 * embedded=true 表示本组件被「订单管理」的补剂订单标签页复用：
 * 只改页面级外壳（页边距 / 重复标题），业务逻辑与独立访问时完全一致，
 * 保证两条入口不会各自演化出不同行为。
 */
const props = withDefaults(
  defineProps<{
    embedded?: boolean;
    /** 从订单中心点进来时，直接把这一单筛出来；没有则回退到地址栏 keyword */
    initialKeyword?: string;
    /** 单笔补剂订单抽屉模式：传入订单主键 id 时只渲染该单详情与操作，不再套外层列表 */
    orderId?: string;
  }>(),
  {
    embedded: false,
    initialKeyword: '',
    orderId: '',
  },
);

const emit = defineEmits<{
  (e: 'refresh'): void;
  (e: 'close'): void;
}>();

const singleOrderMode = computed(() => Boolean(props.orderId));

const route = useRoute();
const router = useRouter();

const statusTabs = [
  { label: '待付款', value: 'PENDING_PAYMENT' },
  { label: '待分装', value: 'PAID' },
  { label: '待发货', value: 'PACKED' },
  { label: '已发货', value: 'SHIPPED' },
  { label: '售后中', value: 'AFTERSALE' },
  { label: '全部', value: '' },
];

const loading = ref(false);
const submitting = ref(false);
const orders = ref<SupplementOrder[]>([]);
const counts = ref<Record<string, number>>({});
const seedKeyword = String(props.initialKeyword || route.query.keyword || '').trim();
const activeStatus = ref(seedKeyword ? '' : 'PAID');
const keyword = ref(seedKeyword);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);

const current = ref<SupplementOrder | null>(null);
const packVisible = ref(false);
const packRows = ref<PackRow[]>([]);
const forcePack = ref(false);
const forceReason = ref('');
const scheduleVisible = ref(false);
const addressVisible = ref(false);
const snapshotVisible = ref(false);
const snapshotData = ref<any>(null);
const addressForm = ref({
  recipientName: '',
  phone: '',
  province: '',
  city: '',
  district: '',
  detail: '',
  reason: '',
});
const scheduleForm = ref({
  packingDate: '',
  allowOverbook: false,
  reason: '',
});
const shipVisible = ref(false);
const shipForm = ref({ trackingNumber: '', carrierCode: '', shippingBoxCount: 1 });
const aftersaleVisible = ref(false);
const aftersaleForm = ref<{
  type: 'REFUND' | 'RESHIP' | 'RECORD_ONLY';
  reason: string;
  amount: number | undefined;
}>({
  type: 'REFUND',
  reason: '',
  amount: undefined,
});
const detailVisible = ref(false);
const confirmPaymentVisible = ref(false);
const confirmPaymentTarget = ref<SupplementOrder | null>(null);
const confirmPaymentForm = ref<{
  paymentMethod: OfflinePaymentChannel;
  payerAccount: string;
  note: string;
}>({
  paymentMethod: 'OFFLINE_WECHAT',
  payerAccount: DEFAULT_FINANCE_ACCOUNT,
  note: '',
});

const cancelDialogVisible = ref(false);
const cancelSubmitting = ref(false);
const cancelTarget = ref<SupplementOrder | null>(null);
const cancelPreview = ref<AdminCancelPreview | null>(null);

const cancelOrderMeta = computed<CancelDialogOrderMeta | null>(() => {
  const order = cancelTarget.value;
  if (!order) return null;
  return {
    orderNo: order.orderNo,
    typeLabel: '补剂订单',
    customerName: order.receiverName || '顾客',
    dogName: order.dogName || undefined,
    statusLabel: SUPPLEMENT_ORDER_STATUS_LABELS[order.status] || order.status,
  };
});

function isRefundProcessing(order: SupplementOrder | null | undefined): boolean {
  if (!order) return false;
  if (order.isRefundProcessing) return true;
  const status = String(order.refundStatus || '').toUpperCase();
  return status === 'PENDING' || status === 'PROCESSING';
}

async function loadOrders() {
  loading.value = true;
  try {
    const res = await supplementOrderApi.list({
      status: activeStatus.value || undefined,
      keyword: keyword.value.trim() || undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    orders.value = res.items;
    total.value = res.total;
  } finally {
    loading.value = false;
  }
}

async function loadCounts() {
  counts.value = await supplementOrderApi.summary();
}

async function reloadSingle(notifyParent = true) {
  if (!props.orderId) return;
  loading.value = true;
  try {
    current.value = await supplementOrderApi.detail(props.orderId);
    if (notifyParent) {
      emit('refresh');
    }
  } finally {
    loading.value = false;
  }
}

async function copyOrderNo(orderNo: string) {
  try {
    await navigator.clipboard.writeText(orderNo);
    ElMessage.success(`已复制订单号：${orderNo}`);
  } catch {
    ElMessage.info(orderNo);
  }
}

async function loadAll() {
  if (singleOrderMode.value) {
    await reloadSingle(true);
    return;
  }
  await Promise.all([loadOrders(), loadCounts()]);
  emit('refresh');
}

function onPageChange(next: number) {
  page.value = next;
  void loadOrders();
}

function formatTime(value: string): string {
  return value ? value.replace('T', ' ').slice(0, 16) : '—';
}

function formatPaymentMethod(method: string | null): string {
  if (method === 'WECHAT_PAY') return '微信支付';
  if (method === 'OFFLINE_WECHAT') return '线下微信收款';
  if (method === 'OFFLINE_ALIPAY') return '线下支付宝收款';
  if (method === 'OTHER') return '其他线下收款';
  if (method === 'MANUAL') return '人工确认收款（历史）';
  if (method === 'RESHIP') return '免费补发（无需付款）';
  return method || '—';
}

function formatForm(code: IngredientPhysicalFormCode | null): string {
  if (!code) return '—';
  return PHYSICAL_FORM_LABELS[code] || code;
}

function openPack(order: SupplementOrder) {
  current.value = order;
  packRows.value = order.items.map((item) => ({
    itemId: item.id,
    name: item.name,
    unit: item.unit,
    packedAmount: item.packedAmount,
    physicalForm: item.physicalForm,
    shelfLifeMonths: item.shelfLifeMonths,
    batchNo: item.batchNo || '',
    sourceExpiryDate: item.sourceExpiryDate
      ? item.sourceExpiryDate.slice(0, 10)
      : '',
  }));
  forcePack.value = false;
  forceReason.value = '';
  packVisible.value = true;
}

function openSchedule(order: SupplementOrder) {
  current.value = order;
  scheduleForm.value = {
    packingDate: order.packingDate || '',
    allowOverbook: false,
    reason: '',
  };
  scheduleVisible.value = true;
}

async function openSnapshot(order: SupplementOrder) {
  snapshotData.value = await supplementOrderApi.getSnapshot(order.id);
  snapshotVisible.value = true;
}

function formatSnapshot(value: unknown) {
  return value ? JSON.stringify(value, null, 2) : '无快照';
}

function openAddress(order: SupplementOrder) {
  current.value = order;
  const parts = String(order.receiverRegion || '').split(/\s+/).filter(Boolean);
  addressForm.value = {
    recipientName: order.receiverName || '',
    phone: order.receiverPhone || '',
    province: parts[0] || '',
    city: parts[1] || '',
    district: parts[2] || '',
    detail: order.receiverDetail || '',
    reason: '',
  };
  addressVisible.value = true;
}

async function submitAddress() {
  if (!current.value) return;
  const form = addressForm.value;
  if (!form.recipientName.trim() || !form.phone.trim() || !form.province.trim() || !form.city.trim() || !form.detail.trim()) {
    ElMessage.warning('收件人、手机号、省市和详细地址不能为空');
    return;
  }
  submitting.value = true;
  try {
    const result = await supplementOrderApi.updateAddress(current.value.id, {
      ...form,
      reason: form.reason.trim() || undefined,
    });
    addressVisible.value = false;
    ElMessage.success(result.needsReprint ? '地址已更新，请重新打印面单' : '地址已更新');
    await loadAll();
  } finally {
    submitting.value = false;
  }
}

async function submitSchedule() {
  if (!current.value) return;
  if (!scheduleForm.value.packingDate) {
    ElMessage.warning('请选择分装日');
    return;
  }
  if (scheduleForm.value.allowOverbook && !scheduleForm.value.reason.trim()) {
    ElMessage.warning('超排必须填写原因');
    return;
  }
  submitting.value = true;
  try {
    current.value = await supplementOrderApi.schedule(current.value.id, {
      packingDate: scheduleForm.value.packingDate,
      allowOverbook: scheduleForm.value.allowOverbook || undefined,
      reason: scheduleForm.value.reason.trim() || undefined,
    });
    scheduleVisible.value = false;
    ElMessage.success('分装日已更新');
    await loadAll();
  } finally {
    submitting.value = false;
  }
}

/** 打印标签是独立路由；嵌入标签页访问时带上来源，标签页的「返回」才知道要回到补剂标签 */
function labelsLocation(orderId: string) {
  return props.embedded
    ? { path: `/supplement-shop/orders/${orderId}/labels`, query: { from: 'orders' } }
    : `/supplement-shop/orders/${orderId}/labels`;
}

async function submitPack() {
  const rows = packRows.value.filter((row) => row.sourceExpiryDate);
  if (rows.length !== packRows.value.length) {
    ElMessage.warning('还有袋子没填原瓶到期日');
    return;
  }

  if (forcePack.value && !forceReason.value.trim()) {
    ElMessage.warning('强制分装必须填写原因');
    return;
  }

  submitting.value = true;
  try {
    const updated = await supplementOrderApi.pack(current.value!.id, {
      items: rows.map((row) => ({
        itemId: row.itemId,
        batchNo: row.batchNo.trim() || undefined,
        sourceExpiryDate: row.sourceExpiryDate,
      })),
      force: forcePack.value || undefined,
      forceReason: forcePack.value ? forceReason.value.trim() : undefined,
    });
    packVisible.value = false;
    current.value = updated;
    await loadAll();

    if (updated.inventoryWarnings?.length) {
      await ElMessageBox.alert(
        `分装已完成，但库存提示如下（不阻断）：\n\n${updated.inventoryWarnings.join('\n')}`,
        '库存提示',
        { type: 'warning', confirmButtonText: '继续' },
      ).catch(() => undefined);
    }

    try {
      await ElMessageBox.confirm(
        '分装完成！现在打印分装标签贴到每一袋上吗？',
        '下一步：打印标签',
        { type: 'success', confirmButtonText: '打印标签', cancelButtonText: '稍后再说' },
      );
      router.push(labelsLocation(updated.id));
    } catch {
      ElMessage.success('分装完成，可以发货了');
    }
  } finally {
    submitting.value = false;
  }
}

async function completeOrder(order: SupplementOrder) {
  await ElMessageBox.confirm('确认手动完成这张订单？售后仍按发货时间计算。', '完成订单', {
    type: 'warning',
  });
  await supplementOrderApi.complete(order.id);
  ElMessage.success('订单已完成');
  await loadAll();
}

function openShip(order: SupplementOrder) {
  current.value = order;
  shipForm.value = { trackingNumber: '', carrierCode: '', shippingBoxCount: 1 };
  shipVisible.value = true;
}

async function submitShip() {
  if (!shipForm.value.trackingNumber.trim()) {
    ElMessage.warning('请填写快递单号');
    return;
  }

  submitting.value = true;
  try {
    const res = await supplementOrderApi.ship(current.value!.id, {
      trackingNumber: shipForm.value.trackingNumber.trim(),
      carrierCode: shipForm.value.carrierCode || undefined,
      shippingBoxCount: shipForm.value.shippingBoxCount,
      // 后台没有「上传快递存根」的入口，这里由管理员显式跳过核对。
      // 小程序端默认一定校验，只有管理员显式传这个开关才放行（2026-11-11）。
      skipWaybillCheck: true,
    });
    if ((res as any)?.packagingWarning) {
      ElMessage.warning((res as any).packagingWarning);
    } else {
      ElMessage.success('已发货');
    }
    shipVisible.value = false;
    await loadAll();
  } finally {
    submitting.value = false;
  }
}

function handleConfirmPayment(order: SupplementOrder) {
  confirmPaymentTarget.value = order;
  confirmPaymentForm.value = {
    paymentMethod: 'OFFLINE_WECHAT',
    payerAccount: order.payerAccount || DEFAULT_FINANCE_ACCOUNT,
    note: '',
  };
  confirmPaymentVisible.value = true;
}

async function submitConfirmPayment() {
  if (!confirmPaymentTarget.value || submitting.value) return;
  submitting.value = true;
  try {
    await supplementOrderApi.confirmPayment(confirmPaymentTarget.value.id, {
      paymentMethod: confirmPaymentForm.value.paymentMethod,
      payerAccount: confirmPaymentForm.value.payerAccount,
      transactionId: confirmPaymentForm.value.note.trim() || undefined,
    });
    confirmPaymentVisible.value = false;
    ElMessage.success('已确认收款');
    await loadAll();
  } finally {
    submitting.value = false;
  }
}

async function handleCancel(order: SupplementOrder) {
  try {
    const preview = await supplementOrderApi.getCancelPreview(order.id);
    if (!preview.cancellable) {
      ElMessage.warning(
        preview.blockReason || preview.lockReason || '当前补剂订单不可取消',
      );
      return;
    }
    cancelTarget.value = order;
    cancelPreview.value = preview;
    cancelDialogVisible.value = true;
  } catch (error: any) {
    ElMessage.error(error?.message || '获取取消预检失败');
  }
}

async function submitCancelOrder(payload: AdminCancelRequest) {
  if (!cancelTarget.value || cancelSubmitting.value) return;
  cancelSubmitting.value = true;
  try {
    const result = await supplementOrderApi.cancel(
      cancelTarget.value.id,
      payload,
    );
    cancelDialogVisible.value = false;
    if (result?.outcome === 'REFUND_PROCESSING') {
      ElMessage.warning(
        result.message || '退款已发起，微信处理中；到账后订单将自动取消',
      );
    } else {
      ElMessage.success(result?.message || '订单已取消');
    }
    await loadAll();
  } catch (error: any) {
    ElMessage.error(error?.message || '取消订单失败');
  } finally {
    cancelSubmitting.value = false;
  }
}

function openAftersale(order: SupplementOrder) {
  current.value = order;
  aftersaleForm.value = { type: 'REFUND', reason: '', amount: undefined };
  aftersaleVisible.value = true;
}

async function handleNotifyDelay(order: SupplementOrder) {
  try {
    const { value } = await ElMessageBox.prompt(
      '会同时发站内消息和订阅消息，告诉顾客发货需要延后。',
      '延迟发货通知',
      {
        inputPlaceholder: '例如：原料到货延迟，预计晚 1 天',
        confirmButtonText: '发送通知',
        cancelButtonText: '返回',
      },
    );
    await supplementOrderApi.notifyDelay(order.id, value || '');
    ElMessage.success('延迟通知已发送');
    await loadAll();
  } catch {
    /* 用户取消 */
  }
}

async function submitAftersale() {
  const reason = aftersaleForm.value.reason.trim();
  if (!reason) {
    ElMessage.warning('请填写售后原因');
    return;
  }

  const orderId = current.value!.id;
  submitting.value = true;
  try {
    if (aftersaleForm.value.type === 'REFUND') {
      const result = await supplementOrderApi.refund(orderId, {
        amount: aftersaleForm.value.amount,
        reason,
      });
      ElMessage.success(
        result.reused
          ? `该订单已有退款记录（${result.status}），未重复发起`
          : `退款已发起：${REFUND_STATUS_LABELS[result.status] || result.status} ¥${result.amount.toFixed(2)}`,
      );
    } else if (aftersaleForm.value.type === 'RESHIP') {
      const result = await supplementOrderApi.reship(orderId, { reason });
      ElMessage.success(`已生成补发单 ${result.reship.orderNo}（0 元，待分装）`);
    } else {
      await supplementOrderApi.aftersale(orderId, { type: 'OTHER', reason });
      ElMessage.success('已登记售后');
    }

    aftersaleVisible.value = false;
    await loadAll();
  } finally {
    submitting.value = false;
  }
}

function openLabels(order: SupplementOrder) {
  router.push(labelsLocation(order.id));
}

function openDetail(order: SupplementOrder) {
  current.value = order;
  detailVisible.value = true;
}

onMounted(() => {
  if (singleOrderMode.value) {
    void reloadSingle(false);
  } else {
    void Promise.all([loadOrders(), loadCounts()]);
  }
});

watch(
  () => props.orderId,
  (next, prev) => {
    if (next && next !== prev) {
      void reloadSingle(false);
    }
  },
);
</script>

<style scoped>
.supplement-orders-panel {
  padding: 20px;
}

/* 嵌进「订单管理」的标签页时，外层已经提供了内容区留白，这里再留一次会显得上下都是空的 */
.supplement-orders-panel.is-embedded {
  padding: 0;
}

.supplement-orders-panel.is-single-drawer {
  padding: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.single-sticky-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 20px;
  border-bottom: 1px solid #ebeef5;
  background: #fff;
  flex-shrink: 0;
}

.single-title-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.single-order-no {
  font-size: 16px;
  font-weight: 600;
  color: #303133;
  font-variant-numeric: tabular-nums;
}

.single-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.single-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px 24px;
}

.single-action-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 14px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f5f7fa;
}

.single-descriptions {
  margin-bottom: 16px;
}

.single-section-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 8px;
}

/* 状态列可能同时有「履约状态」和「售后中/退款中」两个标签 */
.status-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.supplement-orders-panel.is-embedded .page-header {
  margin-top: 4px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
}

.page-header h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
}

.page-desc {
  margin: 8px 0 0;
  font-size: 13px;
  color: #909399;
  max-width: 760px;
}

.tab-badge {
  margin-left: 6px;
  vertical-align: middle;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.toolbar-tip {
  font-size: 13px;
  color: #909399;
}

.muted {
  font-size: 12px;
  color: #909399;
}

.item-line {
  line-height: 1.5;
}

.pager {
  margin-top: 14px;
  justify-content: flex-end;
}

.pack-tip {
  margin: 14px 0;
}

.pack-table {
  margin-top: 8px;
}

.snapshot-json {
  max-height: 60vh;
  overflow: auto;
  background: #f5f7fa;
  padding: 12px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}
.address-alert {
  margin-bottom: 12px;
}
.pack-force {
  margin-top: 14px;
  padding: 12px;
  background: #fdf6ec;
  border-radius: 6px;
}
.pack-actions {
  margin-top: 18px;
  display: flex;
  justify-content: flex-end;
}

.warn {
  color: #e6a23c;
}
</style>
