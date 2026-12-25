import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const detailSource = readFileSync(
  resolve(__dirname, 'staff-orders/detail.vue'),
  'utf8',
);
const shipDrawerSource = readFileSync(
  resolve(__dirname, '../components/shipping/StaffShipDrawer.vue'),
  'utf8',
);
const shipSubmitSource = readFileSync(
  resolve(__dirname, '../api/ship-submit.ts'),
  'utf8',
);
const shipRecipientSource = readFileSync(
  resolve(__dirname, '../components/shipping/ShipRecipientSummary.vue'),
  'utf8',
);
const ordersApiSource = readFileSync(
  resolve(__dirname, '../api/orders.ts'),
  'utf8',
);
const orderShipUtilSource = readFileSync(
  resolve(__dirname, '../utils/order-ship.ts'),
  'utf8',
);
const productionDateUtilSource = readFileSync(
  resolve(__dirname, '../utils/order-production-date.ts'),
  'utf8',
);

describe('staff order address reuse', () => {
  it('exposes staff order address API helpers', () => {
    expect(ordersApiSource).toContain('listOrderCustomerAddresses');
    expect(ordersApiSource).toContain('createOrderCustomerAddress');
    expect(ordersApiSource).toContain('bindOrderCustomerAddress');
    expect(ordersApiSource).toContain('updateOrderCustomerAddress');
    expect(ordersApiSource).toContain('/admin/orders/${orderId}/addresses');
    expect(ordersApiSource).toContain('/admin/orders/${orderId}/address');
  });

  it('shows editable address actions on staff order detail before shipment', () => {
    expect(detailSource).toContain('canEditAddress');
    expect(detailSource).toContain('选择已有地址');
    expect(detailSource).toContain('录入新地址');
    expect(detailSource).toContain('更换地址');
    expect(detailSource).toContain('编辑地址');
    expect(detailSource).toContain('已发货后不可修改');
    expect(detailSource).toContain("['SHIPPED', 'COMPLETED', 'CANCELLED']");
  });

  it('supports selecting, creating, and editing reusable customer addresses', () => {
    expect(detailSource).toContain('addressSelectVisible');
    expect(detailSource).toContain('addressFormVisible');
    expect(detailSource).toContain('loadCustomerAddresses');
    expect(detailSource).toContain('selectCustomerAddress');
    expect(detailSource).toContain('openCreateAddressForm');
    expect(detailSource).toContain('openEditAddressForm');
    expect(detailSource).toContain('saveAddressForm');
    expect(detailSource).toContain('addressForm.isDefault');
  });

  it('groups address selector options by addresses previously used by the current dog', () => {
    expect(detailSource).toContain('该狗狗常用地址');
    expect(detailSource).toContain('客户其他地址');
    expect(detailSource).toContain('dogMatchedAddresses');
    expect(detailSource).toContain('otherCustomerAddresses');
    expect(detailSource).toContain('usedByCurrentDog');
    expect(detailSource).toContain('dogAddressUsageCount');
  });
});

describe('staff order mobile operations', () => {
  it('lets staff copy the full order number from the staff order detail page', () => {
    expect(detailSource).toContain('copyOrderId');
    expect(detailSource).toContain('订单号已复制');
    expect(detailSource).toContain('@tap="copyOrderId"');
  });

  it('keeps shipment contact information usable on staff order detail', () => {
    expect(detailSource).toContain('formatPhoneForStaffOrder');
    expect(detailSource).toContain('copyFullAddress');
    expect(detailSource).toContain('复制地址');
    expect(detailSource).not.toContain("return phone.replace(/(\\d{3})\\d{4}(\\d{4})/, '$1****$2')");
  });

  it('supports shipping directly from staff order detail', () => {
    // 2026-11-11：抽屉抽成组件后，详情页和列表页用的是同一份
    expect(detailSource).toContain('showShippingModal');
    expect(detailSource).toContain('StaffShipDrawer');
    expect(shipDrawerSource).toContain('confirmShipping');
    // 接口调用 2026-11-11 收到 api/ship-submit.ts：鲜食/补剂各走各的
    expect(shipSubmitSource).toContain('/admin/orders/${orderId}/ship');
    expect(detailSource).not.toContain('请在电脑端操作发货');
  });

  it('syncs WeChat shipping info after mobile staff shipment', () => {
    expect(shipSubmitSource).toContain('/staff/shipping/orders/${orderId}/wechat-shipping-upload');
    expect(shipDrawerSource).toContain('微信发货同步失败');
  });

  it('shows production usage, package plan, and ingredient totals on staff order detail', () => {
    // 2026-10-30 改版：制作用量并进「商品与用量」一张卡
    expect(detailSource).toContain('商品与用量');
    expect(detailSource).toContain('原料汇总');
    expect(detailSource).toContain('ingredientUsageRows');
    expect(detailSource).toContain('formatPackagePlan');
    expect(detailSource).toContain('openPackagePanel');
    expect(detailSource).toContain('savePackagePlan');
    expect(detailSource).toContain('修改订单规格');
    expect(detailSource).toContain('suggestedRefundAmount');
    expect(detailSource).toContain('absorbedIncreaseAmount');
    expect(detailSource).toContain('amountUpdated');
    expect(detailSource).toContain('规格和价格已更新');
    expect(detailSource).toContain("['INIT', 'PENDING_PAYMENT', 'PAID'].includes(order.value.status)");
    expect(detailSource).not.toContain('分装合计需等于订单净重');
    expect(detailSource).toContain('pricingBreakdownSnapshot');
    expect(detailSource).toContain('FOOD');
    expect(detailSource).toContain('SUPPLEMENT');
    expect(ordersApiSource).toContain('updateOrderItemPackagePlan');
  });

  it('★ 商品与用量里能直接打开该食谱的最新版（2026-11-14）', () => {
    expect(detailSource).toContain('最新版 ›')
    expect(detailSource).toContain('latestRecipeEntryVisible')
    expect(detailSource).toContain('openLatestRecipe')
    // 只按食谱业务编号打开；URL 不带 dogId，也不带 orderId（那是定制单「交付冻结版」的用法）；
    // 2026-11-15：带 pinRecipe=1，目标页首屏不认账号里的狗，锁死这道食谱最新版
    expect(detailSource).toContain(
      'url: `/pages/recipe-detail/index?recipeId=${encodeURIComponent(recipeId)}&pinRecipe=1`',
    )
  });

  it('★ 试吃装订单不给「最新版」入口（快照 id 是商品 ID，点开必然 404）', () => {
    expect(detailSource).toContain('resolveLatestRecipeId');
    // 订单级兜底：就算快照没带 kind，只要是试吃装也不出入口
    expect(detailSource).toContain('tastingPackOrder: isTastingPack.value');
  });

  it('shows and shares preparation photos from staff order detail', () => {
    expect(detailSource).toContain('备餐图');
    expect(detailSource).toContain('productionPhotos');
    expect(detailSource).toContain('previewProductionPhoto');
    expect(detailSource).toContain('ensureProductionPhotoShareToken');
    expect(detailSource).toContain('data-share-type="photos"');
    expect(detailSource).toContain('/orders/${order.value.id}/share-photos');
    expect(detailSource).toContain('/pages/shared-photos/index?token=${shareToken.value}');
  });

  it('lets staff edit admin remarks that flow into production print tasks', () => {
    expect(detailSource).toContain('管理员备注');
    expect(detailSource).toContain('remarkDraft');
    expect(detailSource).toContain('saveAdminRemark');
    expect(detailSource).toContain('clearAdminRemark');
    expect(detailSource).toContain('会同步到生产制作单和打印版');
    expect(ordersApiSource).toContain('updateAdminOrderRemark');
    expect(detailSource).toContain('updateAdminOrderRemark');
  });

  it('exposes mobile staff actions for price, refund, and dog profile handling', () => {
    expect(detailSource).toContain('openAmountPanel');
    expect(detailSource).toContain('saveAmountAdjustment');
    expect(detailSource).toContain('isOfflinePaidOrder');
    // 2026-10-30 改版：主操作搬到状态下面，按钮文案收成「改价」
    expect(detailSource).toContain('改价');
    expect(detailSource).toContain('openRefundPanel');
    expect(detailSource).toContain('refundAmountDraft');
    expect(detailSource).toContain('saveRefundAdjustment');
    expect(detailSource).toContain('openDogSwitcher');
    expect(detailSource).toContain('switchOrderDog');
    expect(detailSource).toContain('adminRefundOrder');
    expect(ordersApiSource).toContain('updateStaffCustomerServiceAmount');
    expect(ordersApiSource).toContain('listOrderCustomerDogs');
    expect(ordersApiSource).toContain('switchOrderDog');
  });
});

/**
 * 2026-10-30：页面改名 + 订单号对齐新格式。
 *
 * 老板看到的两个问题：
 *   ① 三类订单的详情页标题都叫「订单详情」，分不清是哪一类；
 *   ② 页面里的"订单号"是 uuid（顶部又截了后 8 位），和新的 SK20261030-003 对不上。
 */
describe('staff order detail · 鲜食订单详情', () => {
  const pagesJson = readFileSync(resolve(__dirname, '../pages.json'), 'utf8');

  it('标题改成「鲜食订单详情」，和定制/补剂两个详情页区分开', () => {
    expect(pagesJson).toContain('"navigationBarTitleText": "鲜食订单详情"');
    expect(pagesJson).toContain('"navigationBarTitleText": "补剂订单详情"');
    expect(pagesJson).toContain('"navigationBarTitleText": "定制订单详情"');
  });

  it('订单号显示 orderNo（新格式），老数据才退回 id', () => {
    expect(detailSource).toContain("order.value?.orderNo || order.value?.id");
    expect(detailSource).toContain('{{ displayOrderNo }}');
    // 顶部和「订单信息」必须是同一个号，不能再一个 uuid 一个截断
    // 顶部那行以前写的是「订单 #xxxx」（uuid 后 8 位），现在不能再用这种写法
    expect(detailSource).not.toContain('订单 #{{ orderId.slice(-8) }}');
    expect(detailSource).not.toContain('{{ order.id }}');
  });

  it('复制按钮复制的是页面上显示的那个号', () => {
    expect(detailSource).toContain('const value = displayOrderNo.value');
  });
});

/**
 * 2026-10-30 改版：顶部状态 / 四段进度 / 主操作 / 售后卡。
 *
 * 老板的原话：十个状态、七种顶部颜色，员工记不住；
 * 售后中只有顶部变红，为什么退、到哪一步都看不到。
 */
describe('staff order detail · 状态改版', () => {
  it('顶部只有三种配色：正常绿 / 售后红 / 已取消灰', () => {
    expect(detailSource).toContain("if (isAftersale.value) return 'is-exception'");
    expect(detailSource).toContain("if (isCancelled.value) return 'is-cancelled'");
    expect(detailSource).toContain('.hero.is-exception');
    expect(detailSource).toContain('.hero.is-cancelled');
    // 彩虹色映射已删除
    expect(detailSource).not.toContain('#722ed1');
    expect(detailSource).not.toContain('#13c2c2');
  });

  it('四段进度：下单 → 支付 → 制作 → 发货', () => {
    expect(detailSource).toContain("name: '下单'");
    expect(detailSource).toContain("name: '支付'");
    expect(detailSource).toContain("name: '制作'");
    expect(detailSource).toContain("name: '发货'");
    expect(detailSource).toContain('const firstOpen = rows.findIndex((row) => !row.done)');
  });

  it('主操作贴在状态下面，按状态挑一个', () => {
    expect(detailSource).toContain("label: '确认收款', run: confirmPayment");
    // 2026-10-30：生产制作统一在工作台「生产管理」里开工，这页不再给按钮
    expect(detailSource).not.toContain("label: '开始制作'");
    expect(detailSource).toContain("label: '填写运单并发货', run: shipOrder");
    expect(detailSource).toContain("label: '退款 / 退差价', run: adminRefundOrder");
    expect(detailSource).toContain('class="action-bar"');
  });

  it('★ 商品卡：去封面图、去「换狗」，总净重并进规格那一行（2026-10-31）', () => {
    expect(detailSource).not.toContain('class="product-cover"');
    expect(detailSource).not.toContain('class="product-link"');
    expect(detailSource).not.toContain('openDogSwitcher>换');
    // 规格 / 每日 / 总净重 三种写法放在同一排
    expect(detailSource).toContain('class="specs"');
    expect(detailSource).toContain('总净重 {{ formatGrams(totalQuantityG) }}');
    // 下面那排大数字（总净重/总袋数/食材/补剂）整块去掉
    expect(detailSource).not.toContain('class="usage"');
    expect(detailSource).not.toContain('hasFoodUsage');
  });

  it('★ 发货弹窗能录实际运费（两位小数），并传给后端', () => {
    expect(shipDrawerSource).toContain('actualShippingFeeDraft');
    expect(shipDrawerSource).toContain('实际运费（元）');
    expect(shipDrawerSource).toContain("type=\"digit\"");
    // 正常发货必填运费；无需发货走另一条分支
    expect(shipDrawerSource).toContain('actualShippingFee');
    // 无需发货：不填单号/运费，也不上报微信
    expect(shipDrawerSource).toContain("shippingType: isNoShipping ? 'NOT_REQUIRED' : 'NORMAL'");
    expect(shipSubmitSource).toContain("payload.shippingType === 'NOT_REQUIRED'");
    expect(shipSubmitSource).toContain("wechat: 'skipped'");
    expect(shipDrawerSource).toContain('发货类型');
  });

  it('★ 管理员备注开产后不再显示', () => {
    expect(detailSource).toContain('v-if="remarkVisible"');
    expect(detailSource).toContain("['INIT', 'PENDING_PAYMENT', 'PAID', 'PURCHASING']");
  });

  it('★ 已发货的订单能在详情页改实际运费（2026-11-07）', () => {
    // 入口只挂在「已发货 / 已完成 / 售后中」且已经有这个数的时候
    expect(detailSource).toContain('canEditActualShippingFee');
    expect(detailSource).toContain("['SHIPPED', 'COMPLETED', 'AFTERSALE']");
    expect(detailSource).toContain('改运费');
    // 弹窗走单独接口，不带 shippingType、不重新发货
    expect(detailSource).toContain('/shipping-fee');
    expect(detailSource).toContain("method: 'PATCH'");
    expect(detailSource).toContain('{ actualShippingFee: Number(feeText) }');
    // 两位小数校验和执行一致
    expect(detailSource).toContain('/^\\d+(\\.\\d{1,2})?$/');
  });

  it('★ 从列表带 action=ship 进来会自动打开发货弹窗', () => {
    expect(detailSource).toContain("options.action === 'ship'");
    expect(detailSource).toContain('if (autoShip && canShip.value) shipOrder()');
  });

  it('★ 试吃装详情口径和列表一致：待发货 / 现货可发 / 无需制作（2026-11-10）', () => {
    const hero =
      detailSource.match(/const heroStatusLabel = computed\(\(\) => \{[\s\S]*?\n\}\)/)?.[0] ||
      '';
    const subline =
      detailSource.match(/const heroSubline = computed\(\(\) => \{[\s\S]*?\n\}\)/)?.[0] ||
      '';
    const steps =
      detailSource.match(/const progressSteps = computed\(\(\) => \{[\s\S]*?\n\}\)/)?.[0] ||
      '';
    const hint =
      detailSource.match(/const stageHint = computed\(\(\) => \{[\s\S]*?\n\}\)/)?.[0] ||
      '';

    expect(hero).toContain("isTastingPack.value ? '待发货' : '已付款'");
    expect(subline).toContain('现货在库，可以直接发货');
    expect(steps).toContain('无需制作');
    // 制作格子对试吃装直接算完成，下一步高亮「发货」
    expect(steps).toContain('isTastingPack.value');
    // 缺货排产中（PURCHASING / IN_PRODUCTION）不能提前标记无需制作/已完成
    expect(steps).toContain("o.status === 'PAID'");
    expect(steps).toContain('备货采购中');
    expect(steps).toContain('备货制作中');
    // PAID 不再提示去生产管理里开工；PURCHASING / IN_PRODUCTION 分别给出试吃装专属指引
    expect(hint).toContain('试吃装是现货');
    expect(hint).toContain("isTastingPack.value && o.status === 'PURCHASING'");
    expect(hint).toContain('采购管理 → 今日待买');
    expect(hint).toContain("isTastingPack.value && o.status === 'IN_PRODUCTION'");
  });

  it('★ 试吃装付款即可发货：canShip 认 PAID，普通鲜食仍只认急冻完成（2026-11-10）', () => {
    const canShip =
      detailSource.match(/const canShip = computed\(\(\) => \{[\s\S]*?\n\}\)/)?.[0] ||
      '';
    expect(canShip).toContain("o.type === 'TASTING_PACK'");
    expect(canShip).toContain("['PAID', 'FREEZING']");
    expect(canShip).toContain("o.status === 'FREEZING'");
  });

  it('制作中不给按钮，只给一句提示（这步不归这个页面管）', () => {
    expect(detailSource).toContain('stageHint');
    expect(detailSource).toContain('制作进度在「生产任务」里推进');
  });

  it('售后中能看见类型 / 理由 / 提交时间 / 退款状态', () => {
    expect(detailSource).toContain('aftersale-card');
    expect(detailSource).toContain('order.aftersaleReason');
    expect(detailSource).toContain('order.aftersaleSince');
    expect(detailSource).toContain('aftersaleTypeLabel');
  });

  it('已取消整单作废：灰顶 + 一段说明 + 商品卡压暗', () => {
    expect(detailSource).toContain('本单已取消');
    expect(detailSource).toContain('order.cancellationReason');
    expect(detailSource).toContain('card-voided');
  });

  it('费用拆开算：商品用 amountProduct，不再拿总额冒充商品费', () => {
    expect(detailSource).toContain('amountProduct');
    expect(detailSource).toContain('const productAmount = computed');
    expect(detailSource).not.toContain("'商品费用'");
  });

  it('发货后能看到快递公司和运单号，并能一键复制', () => {
    expect(detailSource).toContain('shippingInfoVisible');
    expect(detailSource).toContain('copyTrackingNumber');
    expect(detailSource).toContain('carrierLabel');
  });
});

/**
 * 2026-10-31：工作台成品调整。
 *
 * 员工在生产现场发现缺口后，不用回电脑后台；这里只记账并决定
 * 顾客是否可见，实际退款仍走原退款流程。
 */
describe('staff order detail · 成品调整', () => {
  it('生产结算后才出现，并显示计划/实际/缺口或余量', () => {
    expect(detailSource).toContain('settlementAdjustmentVisible');
    expect(detailSource).toContain('settlementShortageG');
    expect(detailSource).toContain('settlementSurplusG');
    expect(detailSource).toContain('成品调整');
    expect(detailSource).toContain('计划成品');
    expect(detailSource).toContain('实际成品');
  });

  it('读取财务汇总，并复用现有结算调整接口', () => {
    expect(detailSource).toContain('getAdminOrderFinancialSummary');
    expect(detailSource).toContain('createOrderSettlementAdjustment');
    expect(detailSource).toContain('updateOrderSettlementAdjustmentStatus');
    expect(ordersApiSource).toContain(
      '/admin/orders/${orderId}/settlement-adjustments',
    );
    expect(ordersApiSource).toContain(
      '/admin/orders/${orderId}/settlement-adjustments/${adjustmentId}/status',
    );
  });

  it('按缺口预填建议退款金额，但仍允许修改', () => {
    expect(detailSource).toContain('settlementSuggestedRefundAmount');
    expect(detailSource).toContain('settlementAmountDraft');
    expect(detailSource).toContain(
      'settlementAdjustmentType.value = shortage > 0 ?',
    );
    expect(detailSource).toContain('退款/补收都填正数');
  });

  it('员工可录，只有管理员能标记已处理', () => {
    expect(detailSource).toContain('const isAdminUser');
    expect(detailSource).toContain('markSettlementAdjustmentHandled');
    expect(detailSource).toContain('标记已处理');
    expect(detailSource).toContain(
      'await updateOrderSettlementAdjustmentStatus(',
    );
  });

  it('只记账不动钱，并明确告诉员工', () => {
    expect(detailSource).toContain(
      '这里只记账，不会直接退钱；退款仍走原退款流程。',
    );
    expect(detailSource).toContain('顾客可见');
    expect(detailSource).toContain('visibleToCustomer');
  });

  it('带幂等键，弱网重试不会重复记账', () => {
    expect(detailSource).toContain('settlementRequestId');
    expect(detailSource).toContain('requestId: settlementRequestId.value');
  });
});

describe('staff order detail · 顾客备注', () => {
  it('展示顾客在确认订单页填的备注，不只显示内部备注', () => {
    expect(detailSource).toContain('customerNoteText');
    expect(detailSource).toContain('customRequirements');
    expect(detailSource).toContain('顾客备注');
    expect(detailSource).toContain("join('；')");
  });

  it('同一单多条明细重复的备注只显示一次', () => {
    expect(detailSource).toContain('indexOf(note) === index');
  });
});

describe('staff order detail · 预约制作日', () => {
  it('鲜食订单详情显示顾客预约的制作日期', () => {
    // 2026-11-02：详情页以前只有状态进度和下单时间，看不到这一单排在哪天做
    expect(detailSource).toContain('预约制作日');
    expect(detailSource).toContain('order.targetProductionDate');
    expect(detailSource).toContain('formatProductionDate');
    expect(detailSource).toContain('targetProductionDate?: string | null');
  });

  it('按东八区取日期，避免零点存库导致差一天', () => {
    // 显示逻辑抽到 utils 里单测（order-production-date.spec.ts）；
    // 这里只守住「页面用的是这个函数、不是自己再截一遍字符串」。
    expect(detailSource).toContain('formatProductionDateLabel');
    expect(detailSource).not.toContain('SHANGHAI_OFFSET_MS');
    expect(productionDateUtilSource).toContain('SHANGHAI_OFFSET_MS');
    expect(productionDateUtilSource).toContain('getUTCFullYear()');
  });
});

describe('staff order detail · 管理员改预约制作日（2026-11-08）', () => {
  it('只有管理员、且采购还没开始时才露出「改期」入口', () => {
    expect(detailSource).toContain('v-if="canEditProductionDate"');
    expect(detailSource).toContain('canAdminEditOrderProductionDate');
    expect(detailSource).toContain('isAdminUser.value &&');
    expect(detailSource).toContain('mode="date"');
  });

  it('复用顾客改期的那个接口，不新开后台接口', () => {
    expect(ordersApiSource).toContain('updateOrderProductionDate');
    expect(ordersApiSource).toContain('/orders/${orderId}/production-date');
    expect(detailSource).toContain('updateOrderProductionDate');
  });

  it('改之前先让管理员确认「从哪天改到哪天」', () => {
    expect(detailSource).toContain('确认改期');
    expect(detailSource).toContain('预约制作日将从');
  });

  it('失败提示翻成人话，不把后台英文直接抛给客服', () => {
    expect(detailSource).toContain('describeProductionDateUpdateError');
    expect(detailSource).not.toContain('Cannot update target production date');
    // 状态/权限被拒后刷新页面，入口按真实状态消失
    expect(detailSource).toContain('shouldRefresh');
  });
});

/**
 * 2026-11-10：填单号之前先能看清「寄给谁、哪只狗、寄到哪」。
 *
 * 老板的原话：以前发货弹窗只有物流公司/单号/运费，
 * 得先关掉弹窗回详情页翻地址，再手抄到顺丰下单。
 */
describe('staff order detail · 发货弹窗顶部顾客/狗狗/收货地址', () => {
  it('顾客、狗狗、收货三行放在发货类型之前', () => {
    // 2026-11-11：三行汇总抽成组件，合并发货页也用它
    expect(shipRecipientSource).toContain('class="ship-recipient"');
    expect(shipRecipientSource).toContain('ship-recipient-label">顾客');
    expect(shipRecipientSource).toContain('ship-recipient-label">狗狗');
    expect(shipRecipientSource).toContain('ship-recipient-label">收货');
    // 多只狗怎么拼，仍由详情页算好再传进来
    expect(detailSource).toContain('shipDogSummary');
    // 抽屉里组件挂在这一屏最前面
    const componentAt = shipDrawerSource.indexOf('<ShipRecipientSummary');
    const shippingTypeAt = shipDrawerSource.indexOf("v-if=\"shippingType === 'NORMAL'\"");
    expect(componentAt).toBeGreaterThan(-1);
    expect(componentAt).toBeLessThan(shippingTypeAt);
  });

  it('地址一键复制，复用详情页的复制地址逻辑', () => {
    expect(shipRecipientSource).toContain('class="ship-copy-pill" @tap.stop="copyAddress"');
    expect(shipRecipientSource).toContain('地址已复制');
    // 复制内容带上收货人和电话，粘到顺丰就能用
    expect(shipRecipientSource).toContain('buildOrderAddressCopyText');
    expect(shipRecipientSource).toContain('getOrderAddressPhone');
    expect(shipRecipientSource).toContain('getOrderAddressRegionText');
    expect(shipRecipientSource).toContain('getOrderAddressDetail');
  });

  it('一单多只狗时并列写出来，不是只显示第一只', () => {
    // 2026-11-11：拼法抽到 utils，详情页和列表页共用
    expect(detailSource).toContain('buildShipDogSummary(orderItems.value)');
    expect(orderShipUtilSource).toContain('if (dog && key && !seen.has(key)) seen.set(key, dog)');
    expect(orderShipUtilSource).toContain(".join('；')");
  });

  it('没录地址时给提示，不留一个空白的「复制地址」按钮', () => {
    expect(shipRecipientSource).toContain('未录入收货地址');
    expect(shipRecipientSource).toContain('v-if="address" class="ship-copy-pill"');
  });
});

/**
 * 2026-11-10：旧「后台订单」列表页整页撤掉（老板点头）。
 *
 * 员工端订单入口早已是「订单中心」，这个页面没有任何入口，
 * 里面那套发货弹窗（只有物流公司 + 单号、连运费都没有）也跟着下线，
 * 免得以后维护时把两套发货流程看混。
 */
describe('staff order detail · 旧后台订单列表已下线', () => {
  it('页面文件和路由一起删掉，不留没有入口的死页面', () => {
    expect(existsSync(resolve(__dirname, 'staff-orders/index.vue'))).toBe(false);

    const pagesConfig = JSON.parse(
      readFileSync(resolve(__dirname, '../pages.json'), 'utf8'),
    );
    const subPackage = pagesConfig.subPackages.find(
      (item: { root: string }) => item.root === 'pages/staff-orders',
    );
    expect(subPackage.pages.map((page: { path: string }) => page.path)).toEqual([
      'detail',
      'batch-ship',
    ]);
  });

  it('工作台里指向旧列表的跳转也一起清掉', () => {
    const workbench = readFileSync(resolve(__dirname, 'staff-workbench/index.vue'), 'utf8');
    expect(workbench).not.toContain('/pages/staff-orders/index');
    expect(workbench).toContain('/pages/staff-order-center/index');
  });
});

/**
 * 退款（2026-12-04）
 *
 * 老板全额退款后，详情页也看不出退过款：DTO 里根本没有 refundStatus，
 * 那段「已退款」判断是死代码；费用区也只显示退款前的「实收」。
 */
describe('staff order detail · 退款与停单', () => {
  const detailSource = readFileSync(
    resolve(__dirname, 'staff-orders/detail.vue'),
    'utf8',
  );

  it('★ 费用区写清「已退」和「退款后实收」，不再只显示退款前的数', () => {
    expect(detailSource).toContain('totalRefundedAmount > 0');
    expect(detailSource).toContain('已退');
    expect(detailSource).toContain('退款后实收');
    expect(detailSource).toContain('netPaidAmount');
  });

  it('★ 全额退款 + 还没发货时，退款弹窗给「同时取消订单」并默认勾上', () => {
    expect(detailSource).toContain('cancelOrderOnRefund = ref(true)');
    expect(detailSource).toContain('refundStopsOrderAvailable');
    expect(detailSource).toContain('同时取消这张订单');
    expect(detailSource).toContain(
      'refundStopsOrderAvailable.value && cancelOrderOnRefund.value',
    );
  });

  it('停单开关只在「可取消 PAID 阶段」和「售后中 AFTERSALE 阶段」出现，进入采购/生产/急冻/已发货后不给停单开关（1A）', () => {
    expect(detailSource).not.toContain(
      "!['PAID', 'PURCHASING', 'IN_PRODUCTION', 'FREEZING', 'AFTERSALE'].includes(",
    );
    expect(detailSource).toContain('isLockedFreshFoodStage');
    expect(detailSource).toContain("o.status === 'PAID'");
    expect(detailSource).toContain("else if (o.status !== 'AFTERSALE')");
  });

  it('顶栏「已退款」只在整单退满时出现，退差价不再冒充整单退款', () => {
    expect(detailSource).toContain('if (fullyRefunded.value) return \'已退款\'');
    expect(detailSource).not.toContain(
      "if (refundSucceeded.value && o.status !== 'CANCELLED') return '已退款'",
    );
  });

  it('不是售后中的单也有退款卡片（整单退款不改订单状态）', () => {
    expect(detailSource).toContain('!isAftersale && totalRefundedAmount > 0');
    expect(detailSource).toContain('已全额退回');
    expect(detailSource).toContain('部分退回');
  });

  it('Task 7: 补回「切换狗狗」按钮（未发货/未完成/未取消前调用 openDogSwitcher）', () => {
    expect(detailSource).toContain('canSwitchDog');
    expect(detailSource).toContain('切换狗狗');
    expect(detailSource).toContain('@tap="openDogSwitcher"');
  });

  it('Task 7: 鲜食详情页接入 AdminCancelOrderDrawer，仅管理员可见，并按 1A 提示锁死阶段仅支持退差价', () => {
    expect(detailSource).toContain('AdminCancelOrderDrawer');
    expect(detailSource).toContain('getAdminOrderCancelPreview');
    expect(detailSource).toContain('adminCancelOrder');
    expect(detailSource).toContain('isAdminUser');
    expect(detailSource).toContain('仅支持退差价');
  });

  it('Task 7: AdminCancelOrderDrawer 实现老板方案 A（核对卡片 + 4 个快捷词 + 线下退款只读全额 + 勾选锁）', () => {
    const drawerSource = readFileSync(
      resolve(__dirname, '../components/order/AdminCancelOrderDrawer.vue'),
      'utf8',
    );
    expect(drawerSource).toContain('下错狗狗');
    expect(drawerSource).toContain('顾客改主意');
    expect(drawerSource).toContain('测试 / 自用单');
    expect(drawerSource).toContain('信息填错重下');
    expect(drawerSource).toContain('我已核对订单与狗狗信息');
    expect(drawerSource).toContain('AccountPicker');
    expect(drawerSource).toContain('OFFLINE_REFUND');
    expect(drawerSource).toContain('WECHAT_REFUND');
  });

  it('Review #12: cancelOrderMeta.statusLabel 使用中文状态标签（heroStatusLabel），不传英文枚举', () => {
    expect(detailSource).toContain(
      "statusLabel: heroStatusLabel.value || getStatusText(order.value?.status) || ''",
    );
  });

  it('Spec 2: 鲜食自用单展示「自用」标签、完工自动完成提示、SELF_USE 映射为「内部自用」，隐藏缺地址警告、地址锁定提示与退款入口', () => {
    expect(detailSource).toContain('order.isSelfUse');
    expect(detailSource).toContain("SELF_USE: '内部自用'");
    expect(detailSource).toContain('制作完工已自动完成（内部自用）');
    expect(detailSource).toContain('内部自用免邮寄，无需收货地址');
    expect(detailSource).toContain('v-else-if="!order.isSelfUse" class="address-lock-hint"');
  });

  it('Audit #5, #13 & #15: 确认收款按 isAdminUser 门控，退款中/自用单禁发，退款处理中横幅对 STAFF 可见，自用单隐藏成品调整，取消抽屉含 OTHER 芯片', () => {
    expect(detailSource).toContain(
      "return isAdminUser.value && order.value && order.value.status === 'PENDING_PAYMENT'",
    );
    expect(detailSource).toContain('if (isOrderRefundProcessing.value || o.isSelfUse) return false');
    expect(detailSource).toContain(
      'v-if="order && order.status !== \'CANCELLED\' && isOrderRefundProcessing"',
    );
    expect(detailSource).toContain('退款处理中 · 到账后自动取消（期间禁止发货）');
    expect(detailSource).toContain('if (Boolean(order.value.isSelfUse)) return false');

    const drawerSource = readFileSync(
      resolve(__dirname, '../components/order/AdminCancelOrderDrawer.vue'),
      'utf8',
    );
    expect(drawerSource).toContain("{ value: 'OTHER', label: '其他方式' }");
  });
});
