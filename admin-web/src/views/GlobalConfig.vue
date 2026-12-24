<template>
  <div class="global-config-page">
    <!-- Page Header -->
    <div class="page-header">
      <h2>全局配置管理</h2>
    </div>

    <!-- Configuration Form -->
    <el-card class="config-card">
      <el-form
        ref="formRef"
        :model="form"
        :rules="rules"
        label-width="220px"
        v-loading="loading"
      >
        <el-divider content-position="left">定价配置</el-divider>

        <el-form-item label="人工时薪（元/小时）" prop="laborHourlyRate">
          <el-input-number
            v-model="form.laborHourlyRate"
            :min="0"
            :step="1"
            :precision="2"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">用于计算生产批次的人工成本</span>
        </el-form-item>

        <el-form-item label="目标利润率" prop="targetMargin">
          <el-input-number
            v-model="form.targetMargin"
            :min="0"
            :max="1"
            :step="0.01"
            :precision="2"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">例如: 0.4 表示40%利润率</span>
        </el-form-item>

        <el-form-item label="间接成本（元/kg）" prop="overheadCostPerKg">
          <el-input-number
            v-model="form.overheadCostPerKg"
            :min="0"
            :step="0.1"
            :precision="2"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">包括设备折旧、水电等间接成本</span>
        </el-form-item>

        <el-form-item label="原料价格自动审核阈值" prop="ingredientPriceAutoApproveThreshold">
          <el-input-number
            v-model="form.ingredientPriceAutoApproveThreshold"
            :min="0"
            :max="1"
            :step="0.01"
            :precision="2"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">0.08 表示价格波动 8% 以内自动生效，超出则保留给老板审核</span>
        </el-form-item>

        <el-divider content-position="left">生产配置</el-divider>

        <el-form-item label="默认批次产能（克）" prop="defaultBatchCapacityG">
          <el-input-number
            v-model="form.defaultBatchCapacityG"
            :min="0"
            :step="100"
            :precision="0"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">单个生产批次的默认产能</span>
        </el-form-item>

        <el-form-item label="目标批次利用率" prop="targetBatchUtilization">
          <el-input-number
            v-model="form.targetBatchUtilization"
            :min="0"
            :max="1"
            :step="0.05"
            :precision="2"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">例如: 0.8 表示80%利用率</span>
        </el-form-item>

        <el-form-item label="补充剂损耗率" prop="supplementLossRate">
          <el-input-number
            v-model="form.supplementLossRate"
            :min="1"
            :step="0.01"
            :precision="3"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">例如: 1.05 表示5%损耗</span>
        </el-form-item>

        <el-form-item label="内部生产损耗系数" prop="productionLossRate">
          <el-input-number
            v-model="form.productionLossRate"
            :min="1"
            :max="2"
            :step="0.01"
            :precision="3"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">1.07 = 7% 损耗；用于投料/成本/补剂计算</span>
        </el-form-item>

        <el-divider content-position="left">生产与库存</el-divider>

        <el-form-item label="完工自动扣减原料库存">
          <el-switch v-model="form.autoDeductInventoryOnProduction" />
          <div class="form-tip form-tip-block">
            车间的锅点「完成」时，按配方（含损耗）算出每样原料用了多少并扣减原料库存。
            <br />
            <strong>开启前请先盘点一次</strong>：账面本来就与实际不符的话，
            第一次扣完数字会对不上，容易让人以为系统算错了。
            <br />
            关闭时系统仍会记录每锅的原料用量，可在后台手工补扣。
          </div>
        </el-form-item>

        <el-form-item label="日采也按净额下单">
          <el-switch v-model="form.dailyNetOrderingEnabled" />
          <div class="form-tip form-tip-block">
            开启后日采也按「需求 − 现存 + 已占用 − 在途」下单，避免重复买。
            <br />
            <strong>建议先跑一周影子模式</strong>，对比新旧缺口再正式开。
          </div>
        </el-form-item>

        <el-form-item label="净额影子模式">
          <el-switch v-model="form.inventoryNetShadowEnabled" />
          <div class="form-tip form-tip-block">
            开关关着时也算一遍净额，只在日志里对比新旧缺口，不改变下单。
          </div>
        </el-form-item>

        <el-divider content-position="left">订单配置</el-divider>

        <el-form-item label="最小订单重量（克）" prop="minOrderWeightG">
          <el-input-number
            v-model="form.minOrderWeightG"
            :min="100"
            :step="100"
            :precision="0"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">单个订单的最小重量要求</span>
        </el-form-item>

        <el-form-item label="15天装折扣率" prop="cycle15DiscountRate">
          <el-input-number
            v-model="form.cycle15DiscountRate"
            :min="0.5"
            :max="1"
            :step="0.01"
            :precision="2"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">0.98 表示 98 折，1.00 表示不打折（作用于包邮总价）</span>
        </el-form-item>

        <el-form-item label="30天装折扣率" prop="cycle30DiscountRate">
          <el-input-number
            v-model="form.cycle30DiscountRate"
            :min="0.5"
            :max="1"
            :step="0.01"
            :precision="2"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">0.95 表示 95 折，1.00 表示不打折（作用于包邮总价）</span>
        </el-form-item>

        <el-form-item label="支付超时时间（分钟）" prop="paymentTimeoutMinutes">
          <el-input-number
            v-model="form.paymentTimeoutMinutes"
            :min="5"
            :max="180"
            :step="5"
            :precision="0"
            :controls="true"
            style="width: 300px"
          />
          <span class="form-tip">未支付订单超时自动取消时间（建议30分钟）</span>
        </el-form-item>

        <el-divider content-position="left">包材自动扣减与配套配置</el-divider>

        <el-form-item label="启用包材自动扣减">
          <div class="pkg-master-row">
            <el-switch v-model="form.packagingDeductionEnabled" />
            <el-button
              size="small"
              type="primary"
              plain
              :loading="packagingOptionsLoading"
              @click="handleAutoMatchPackaging"
            >
              一键智能匹配现有包材档案
            </el-button>
          </div>
          <div class="form-tip form-tip-block">
            总开关：开启前请先完成包材期初盘点，并确认下方各项包材档案已选齐。
          </div>
        </el-form-item>

        <el-form-item label="配置体检">
          <el-alert
            v-if="livePackagingIssues.length === 0"
            type="success"
            :closable="false"
            show-icon
            title="全部包材档案已配置完整，可随时开启自动扣减"
          />
          <el-alert
            v-else
            type="warning"
            :closable="false"
            show-icon
            :title="`还有 ${livePackagingIssues.length} 项包材未绑定档案（可点上方「一键智能匹配」自动填好再核对）`"
          >
            <template #default>
              <div class="pkg-issue-list">
                <div v-for="(issue, idx) in livePackagingIssues" :key="idx">
                  · {{ issue.label }}：{{ issue.message }}
                </div>
              </div>
            </template>
          </el-alert>
        </el-form-item>

        <el-form-item label="分场景开关">
          <div class="pkg-sub-switches">
            <label class="pkg-switch-item">
              <el-switch
                v-model="pkgConfig.freshProductionEnabled"
                :disabled="!form.packagingDeductionEnabled"
              />
              <span>鲜食 / 试吃装生产完工扣内包装</span>
            </label>
            <label class="pkg-switch-item">
              <el-switch
                v-model="pkgConfig.freshShippingEnabled"
                :disabled="!form.packagingDeductionEnabled"
              />
              <span>鲜食 / 试吃装确认发货扣外包装（含试吃装自封袋）</span>
            </label>
            <label class="pkg-switch-item">
              <el-switch
                v-model="pkgConfig.supplementShippingEnabled"
                :disabled="!form.packagingDeductionEnabled"
              />
              <span>补剂商城确认发货扣全套包材</span>
            </label>
          </div>
        </el-form-item>

        <!-- 1. 鲜食 / 试吃装内包装 -->
        <div class="pkg-section-box">
          <div class="pkg-section-title">
            一、鲜食 / 试吃装内包装（生产完工自动扣）
          </div>
          <div class="pkg-section-desc">
            鲜食订单全部锅完工时：按「每道菜 × 每种规格」扣对应真空袋，自封袋与产品标签按下方比例向上取整同步扣减；试吃装备货锅完工时扣真空袋 + 每袋 1 张产品标签，发货时再按每个食谱扣 1 个 20×30cm 鲜食自封袋。
          </div>

          <el-table
            :data="pkgConfig.vacuumBagTiers"
            border
            size="small"
            class="pkg-table"
          >
            <el-table-column label="单袋规格区间（g，可修改）" width="250">
              <template #default="{ row }">
                <div class="pkg-range-edit">
                  <el-input-number
                    v-model="row.minSpecG"
                    :min="0"
                    :max="5000"
                    :precision="0"
                    :controls="false"
                    size="small"
                    placeholder="不限(0起)"
                    style="width: 84px"
                    @change="refreshTierLabel(row)"
                  />
                  <span class="pkg-range-sep">～</span>
                  <el-input-number
                    v-model="row.maxSpecG"
                    :min="1"
                    :max="5000"
                    :precision="0"
                    :controls="false"
                    size="small"
                    placeholder="不限(以上)"
                    style="width: 84px"
                    @change="refreshTierLabel(row)"
                  />
                </div>
                <div class="pkg-range-preview">
                  生效范围：<strong>{{ formatTierRange(row.minSpecG, row.maxSpecG) }}</strong>
                  <span class="pkg-range-hint">（含下限、不含上限）</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="对应食品真空袋档案" min-width="220">
              <template #default="{ row }">
                <el-select
                  v-model="row.vacuumBagIngredientId"
                  filterable
                  clearable
                  placeholder="请选择食品真空袋"
                  style="width: 100%"
                >
                  <el-option
                    v-for="item in packagingIngredients"
                    :key="item.id"
                    :label="formatPackagingOption(item)"
                    :value="item.id"
                  />
                </el-select>
              </template>
            </el-table-column>
            <el-table-column label="鲜食自封袋扣减比例" width="195">
              <template #default="{ row }">
                <div class="pkg-inline-num">
                  <span>每</span>
                  <el-input-number
                    v-model="row.bagsPerZipAndLabel"
                    :min="1"
                    :max="200"
                    :precision="0"
                    size="small"
                    style="width: 92px"
                  />
                  <span>袋扣 1 个</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="自封袋 & 标签换算一览" width="185">
              <template #default="{ row }">
                <div class="pkg-ratio-summary">
                  每 {{ row.bagsPerZipAndLabel || 1 }} 袋 → 1 自封袋 + {{ pkgConfig.freshLabelsPerZipBag ?? 1 }} 标签
                </div>
                <div class="pkg-range-hint">按每道菜×规格向上取整</div>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="66" align="center">
              <template #default="{ $index }">
                <el-button
                  link
                  type="danger"
                  size="small"
                  :disabled="pkgConfig.vacuumBagTiers.length <= 1"
                  @click="removeVacuumBagTier($index)"
                >
                  删除
                </el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="pkg-tier-actions">
            <el-button size="small" @click="addVacuumBagTier">+ 新增规格区间</el-button>
            <el-button size="small" plain @click="resetDefaultVacuumBagTiers">恢复默认 4 档（70 / 120 / 200g）</el-button>
          </div>

          <el-form-item label="鲜食自封袋（20×30cm）" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.freshZipBagIngredientId"
              filterable
              clearable
              placeholder="请选择 20×30cm 鲜食自封袋"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip">鲜食完工按上方各规格比例向上取整扣；试吃装发货按每食谱 1 个扣</span>
          </el-form-item>

          <el-form-item label="产品标签（70×100mm）" prop="defaultProductLabelId" class="pkg-sub-item">
            <el-select
              v-model="form.defaultProductLabelId"
              filterable
              clearable
              placeholder="请选择 70×100mm 产品标签"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
          </el-form-item>

          <el-form-item label="鲜食标签扣减比例" class="pkg-sub-item">
            <div class="pkg-inline-num">
              <span>每 1 个鲜食自封袋配</span>
              <el-input-number
                v-model="pkgConfig.freshLabelsPerZipBag"
                :min="0"
                :max="10"
                :precision="0"
                size="small"
                style="width: 100px"
              />
              <span>张 70×100mm 产品标签</span>
            </div>
            <span class="form-tip">默认 1:1（每个自封袋贴 1 张）；试吃装固定每 1 袋扣 1 张</span>
          </el-form-item>

          <!-- 实时试算看检 -->
          <div class="pkg-preview-box">
            <div class="pkg-preview-header">
              <span class="pkg-preview-title">鲜食内包装扣减 · 实时试算看检</span>
              <div class="pkg-preview-inputs">
                <span>单袋</span>
                <el-input-number
                  v-model="freshPreviewSpecG"
                  :min="1"
                  :max="5000"
                  :precision="0"
                  size="small"
                  style="width: 105px"
                />
                <span>g ×</span>
                <el-input-number
                  v-model="freshPreviewBags"
                  :min="1"
                  :max="1000"
                  :precision="0"
                  size="small"
                  style="width: 105px"
                />
                <span>袋</span>
              </div>
            </div>
            <div v-if="freshPreviewResult" class="pkg-preview-result">
              <div class="pkg-preview-item">
                <span class="pkg-preview-k">命中档位：</span>
                <el-tag size="small" type="info">{{ freshPreviewResult.tierLabel }}</el-tag>
              </div>
              <div class="pkg-preview-item">
                <span class="pkg-preview-k">食品真空袋：</span>
                <strong>{{ freshPreviewResult.vacuumBagName }}</strong> × {{ freshPreviewResult.vacuumBagCount }} 个
              </div>
              <div class="pkg-preview-item">
                <span class="pkg-preview-k">鲜食自封袋：</span>
                <strong>{{ freshPreviewResult.zipBagName }}</strong> × {{ freshPreviewResult.zipBagCount }} 个
                <span class="pkg-range-hint">（每 {{ freshPreviewResult.bagsPerZip }} 袋扣 1 个，向上取整）</span>
              </div>
              <div class="pkg-preview-item">
                <span class="pkg-preview-k">产品标签：</span>
                <strong>{{ freshPreviewResult.labelName }}</strong> × {{ freshPreviewResult.labelCount }} 张
                <span class="pkg-range-hint">（每自封袋配 {{ freshPreviewResult.labelsPerZip }} 张）</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 2. 外箱与冷链配套 -->
        <div class="pkg-section-box">
          <div class="pkg-section-title">
            二、外箱与冷链配套（确认发货自动扣 · 鲜食与补剂共用）
          </div>
          <div class="pkg-section-desc">
            鲜食单笔发货与一票发货均按此表扣减泡沫箱、保温袋和冰袋（自用/无需发货单不扣）。若某种箱型不需要保温袋（如 6 号箱），将「配套保温袋」留空即可。
          </div>

          <el-form-item label="默认冰袋档案" prop="defaultIcePackId" class="pkg-sub-item">
            <el-select
              v-model="form.defaultIcePackId"
              filterable
              clearable
              placeholder="请选择冰袋包材档案"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
          </el-form-item>

          <el-table
            :data="pkgConfig.boxPairings"
            border
            size="small"
            class="pkg-table"
            empty-text="尚未添加泡沫箱配套，可点「新增箱型配套」或上方「一键智能匹配」"
          >
            <el-table-column label="泡沫箱档案" min-width="220">
              <template #default="{ row }">
                <el-select
                  v-model="row.boxIngredientId"
                  filterable
                  placeholder="请选择泡沫箱"
                  style="width: 100%"
                >
                  <el-option
                    v-for="item in foamBoxOptions"
                    :key="item.id"
                    :label="formatPackagingOption(item)"
                    :value="item.id"
                  />
                </el-select>
              </template>
            </el-table-column>
            <el-table-column label="配套保温袋（留空 = 不套保温袋）" min-width="220">
              <template #default="{ row }">
                <el-select
                  v-model="row.thermalBagIngredientId"
                  filterable
                  clearable
                  placeholder="不套保温袋"
                  style="width: 100%"
                >
                  <el-option
                    v-for="item in thermalBagOptions"
                    :key="item.id"
                    :label="formatPackagingOption(item)"
                    :value="item.id"
                  />
                </el-select>
              </template>
            </el-table-column>
            <el-table-column label="标配冰袋数" width="140">
              <template #default="{ row }">
                <el-input-number
                  v-model="row.icePacks"
                  :min="0"
                  :max="20"
                  :precision="0"
                  size="small"
                  style="width: 110px"
                />
              </template>
            </el-table-column>
            <el-table-column label="操作" width="80" align="center">
              <template #default="{ $index }">
                <el-button link type="danger" size="small" @click="removeBoxPairing($index)">
                  删除
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <div style="margin-top: 8px">
            <el-button size="small" @click="addBoxPairing">+ 新增箱型配套</el-button>
          </div>
        </div>

        <!-- 3. 补剂商城包材 -->
        <div class="pkg-section-box">
          <div class="pkg-section-title">
            三、补剂商城包材（确认发货统一扣减）
          </div>
          <div class="pkg-section-desc">
            正常快递发货扣全套内包装 + 6 号泡沫箱（不套保温袋）+ 冰袋；无需发货（自用单）只扣内包装、不扣泡沫箱和冰袋。
          </div>

          <el-form-item label="6×8cm 铝箔分装袋" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.supplementPouchTiers.small6x8IngredientId"
              filterable
              clearable
              placeholder="请选择 6×8cm 铝箔分装袋"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip">粉剂 &lt; 10g ｜ 胶囊 ≤ 2 粒 ｜ 片剂 ≤ 3 片</span>
          </el-form-item>

          <el-form-item label="8×11cm 铝箔分装袋" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.supplementPouchTiers.medium8x11IngredientId"
              filterable
              clearable
              placeholder="请选择 8×11cm 铝箔分装袋"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip">粉剂 10～25g（含）｜ 胶囊 3～5 粒 ｜ 片剂 4～15 片</span>
          </el-form-item>

          <el-form-item label="10×15cm 铝箔分装袋" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.supplementPouchTiers.large10x15IngredientId"
              filterable
              clearable
              placeholder="请选择 10×15cm 铝箔分装袋"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip">粉剂 &gt; 25g ｜ 胶囊 &gt; 5 粒 ｜ 片剂 &gt; 15 片</span>
          </el-form-item>

          <el-form-item label="补剂标签（40×60mm）" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.supplementLabelIngredientId"
              filterable
              clearable
              placeholder="请选择 40×60mm 补剂标签"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip">每个铝箔分装袋扣 1 张，每套自封袋额外扣 1 张封面标签</span>
          </el-form-item>

          <el-form-item label="补剂自封袋（10×20cm）" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.supplementZipBagIngredientId"
              filterable
              clearable
              placeholder="请选择 10×20cm 补剂分装自封袋"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip">每份扣 1 个（装该份全部铝箔分装袋）</span>
          </el-form-item>

          <el-form-item label="干燥剂档案" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.supplementDesiccantIngredientId"
              filterable
              clearable
              placeholder="请选择干燥剂"
              style="width: 360px"
            >
              <el-option
                v-for="item in packagingIngredients"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip">每个补剂自封袋扣 1 包（即每份 1 包）</span>
          </el-form-item>

          <el-form-item label="补剂默认外箱" class="pkg-sub-item">
            <el-select
              v-model="pkgConfig.supplementBoxIngredientId"
              filterable
              clearable
              placeholder="请选择 6 号泡沫箱"
              style="width: 260px"
            >
              <el-option
                v-for="item in foamBoxOptions"
                :key="item.id"
                :label="formatPackagingOption(item)"
                :value="item.id"
              />
            </el-select>
            <span class="form-tip" style="margin-right: 8px">每箱冰袋数：</span>
            <el-input-number
              v-model="pkgConfig.supplementIcePacksPerBox"
              :min="0"
              :max="10"
              :precision="0"
              size="small"
              style="width: 100px"
            />
            <span class="form-tip">6 号箱不套保温袋，默认每单 1 箱 + 2 个冰袋</span>
          </el-form-item>
        </div>

        <el-divider content-position="left">图片与视觉素材</el-divider>

        <el-form-item label="食品真空袋示例图" prop="packageExampleImageUrl">
          <div class="image-upload-container">
            <div v-if="form.packageExampleImageUrl" class="uploaded-image">
              <el-image
                :src="form.packageExampleImageUrl"
                fit="contain"
                style="width: 200px; height: 150px; border-radius: 4px; border: 1px solid #dcdfe6;"
                :preview-src-list="[form.packageExampleImageUrl]"
              />
              <el-button type="danger" size="small" @click="handleRemovePackageImage" style="margin-top: 8px">
                删除图片
              </el-button>
            </div>
            <div v-else class="upload-placeholder">
              <el-icon :size="40" color="#dcdfe6"><Picture /></el-icon>
              <div class="upload-text">点击上传示例图</div>
              <el-button type="primary" size="small" @click="handleUploadPackageImage">
                选择图片
              </el-button>
            </div>
          </div>
          <div class="form-tip">建议尺寸：800×600px，支持jpg、png格式，大小不超过2MB</div>
        </el-form-item>

        <el-divider content-position="left">运费模板管理</el-divider>

        <el-form-item label="默认运费模板" prop="defaultShippingTemplateId">
          <el-select
            v-model="form.defaultShippingTemplateId"
            placeholder="选择默认运费模板"
            style="width: 300px"
            clearable
          >
            <el-option
              v-for="template in shippingTemplates"
              :key="template.id"
              :label="template.name"
              :value="template.id"
              :disabled="!template.isActive"
            >
              <span>{{ template.name }}</span>
              <el-tag v-if="template.isActive" type="success" size="small" style="margin-left: 8px">激活</el-tag>
            </el-option>
          </el-select>
          <span class="form-tip">选择默认使用的运费模板</span>
        </el-form-item>

        <el-form-item>
          <el-button type="primary" plain @click="showShippingTemplateDialog">
            管理运费模板
          </el-button>
        </el-form-item>

        <el-divider content-position="left">配送管理</el-divider>

        <el-form-item label="快递公司logo" prop="shippingCompanyLogoUrl">
          <div class="image-upload-container">
            <div v-if="form.shippingCompanyLogoUrl" class="uploaded-image">
              <el-image
                :src="form.shippingCompanyLogoUrl"
                fit="contain"
                style="width: 200px; height: 150px; border-radius: 4px; border: 1px solid #dcdfe6;"
                :preview-src-list="[form.shippingCompanyLogoUrl]"
              />
              <el-button type="danger" size="small" @click="handleRemoveShippingLogo" style="margin-top: 8px">
                删除图片
              </el-button>
            </div>
            <div v-else class="upload-placeholder">
              <el-icon :size="40" color="#dcdfe6"><Picture /></el-icon>
              <div class="upload-text">点击上传logo</div>
              <el-button type="primary" size="small" @click="handleUploadShippingLogo">
                选择图片
              </el-button>
            </div>
          </div>
          <div class="form-tip">建议尺寸：200×200px，支持jpg、png格式，大小不超过2MB</div>
        </el-form-item>

        <el-divider content-position="left">首页背景图配置</el-divider>

        <el-form-item label="首页头部背景图" prop="homeHeaderBgImageUrl">
          <div class="image-upload-container">
            <div v-if="form.homeHeaderBgImageUrl" class="uploaded-image">
              <el-image
                :src="form.homeHeaderBgImageUrl"
                fit="cover"
                style="width: 375px; height: 200px; border-radius: 4px; border: 1px solid #dcdfe6;"
                :preview-src-list="[form.homeHeaderBgImageUrl]"
              />
              <el-button type="danger" size="small" @click="handleRemoveHomeHeaderBg" style="margin-top: 8px">
                删除图片
              </el-button>
            </div>
            <div v-else class="upload-placeholder">
              <el-icon :size="40" color="#dcdfe6"><Picture /></el-icon>
              <div class="upload-text">点击上传背景图</div>
              <el-button type="primary" size="small" @click="handleUploadHomeHeaderBg">
                选择图片
              </el-button>
            </div>
          </div>
          <div class="form-tip">建议尺寸：1125×600px，支持jpg、png、webp格式，大小不超过5MB；上传后会自动压缩为小程序专用图。未配置时显示默认紫色渐变。</div>
        </el-form-item>

        <el-divider content-position="left">DIY制作单背景图配置</el-divider>

        <el-form-item label="制作单头部背景图" prop="diySheetHeaderBgImageUrl">
          <div class="image-upload-container">
            <div v-if="form.diySheetHeaderBgImageUrl" class="uploaded-image">
              <el-image
                :src="form.diySheetHeaderBgImageUrl"
                fit="cover"
                style="width: 480px; height: 92px; border-radius: 4px; border: 1px solid #dcdfe6;"
                :preview-src-list="[form.diySheetHeaderBgImageUrl]"
              />
              <el-button type="danger" size="small" @click="handleRemoveDiySheetHeaderBg" style="margin-top: 8px">
                删除图片
              </el-button>
            </div>
            <div v-else class="upload-placeholder">
              <el-icon :size="40" color="#dcdfe6"><Picture /></el-icon>
              <div class="upload-text">点击上传制作单背景图</div>
              <el-button type="primary" size="small" @click="handleUploadDiySheetHeaderBg">
                选择图片
              </el-button>
            </div>
          </div>
          <div class="form-tip">建议尺寸：2400×460px 或 1200×230px，支持jpg、png格式，大小不超过2MB。替换或删除时会自动删除 COS 中旧图片。</div>
        </el-form-item>

        <el-divider content-position="left">制作设备推荐配置</el-divider>

        <el-form-item label="推荐设备管理">
          <div class="equipment-buttons">
            <el-button
              v-for="equipment in defaultEquipments"
              :key="equipment.id"
              type="primary"
              plain
              @click="handleEditEquipment(equipment.id)"
            >
              {{ equipment.name }}
            </el-button>
          </div>
          <span class="form-tip">点击按钮配置各设备的推荐信息</span>
        </el-form-item>

        <el-divider content-position="left">健康管理 · 疫苗板块与到期提醒</el-divider>

        <el-form-item label="疫苗板块开关" prop="vaccineFeatureEnabled">
          <el-switch v-model="form.vaccineFeatureEnabled" />
          <span class="form-tip">应急总开关：关闭后小程序隐藏疫苗板块且停止每日到期提醒推送</span>
        </el-form-item>

        <el-form-item
          v-if="form.vaccineFeatureEnabled === false"
          label="关闭说明文案"
          prop="vaccineFeatureNotice"
        >
          <el-input
            v-model="form.vaccineFeatureNotice"
            maxlength="200"
            clearable
            placeholder="例如：疫苗板块维护中，稍后重新开放"
            style="width: 420px"
          />
          <span class="form-tip">关闭期间向顾客展示的简短说明（选填）</span>
        </el-form-item>

        <el-form-item label="疫苗提醒微信模板编号" prop="wechatTemplateVaccineReminder">
          <el-input
            v-model="form.wechatTemplateVaccineReminder"
            maxlength="120"
            clearable
            placeholder="留空则默认沿用鲜食排期提醒模板"
            style="width: 420px"
          />
          <span class="form-tip">微信公众平台申请的疫苗/养宠日历订阅消息模板编号（保存即生效）</span>
        </el-form-item>

        <el-form-item label="复诊提醒微信模板编号" prop="wechatTemplateFollowUpReminder">
          <el-input
            v-model="form.wechatTemplateFollowUpReminder"
            maxlength="120"
            clearable
            placeholder="留空则默认沿用疫苗或鲜食排期提醒模板"
            style="width: 420px"
          />
          <span class="form-tip">复诊前一天定时推送给家长的微信订阅消息模板编号（保存即生效）</span>
        </el-form-item>

        <el-form-item label="体重提醒微信模板编号" prop="wechatTemplateWeightReminder">
          <el-input
            v-model="form.wechatTemplateWeightReminder"
            maxlength="120"
            clearable
            placeholder="留空则默认沿用疫苗或鲜食排期提醒模板"
            style="width: 420px"
          />
          <span class="form-tip">定期称重与防忘预警推送给家长的微信订阅消息模板编号（默认复用「养宠日历提醒」，保存即生效）</span>
        </el-form-item>

        <el-form-item>
          <el-button type="primary" @click="handleSubmit" :loading="saving">
            保存配置
          </el-button>
          <el-button @click="handleReset">重置</el-button>
        </el-form-item>
      </el-form>
    </el-card>

    <!-- 运费模板管理对话框 -->
    <el-dialog
      v-model="shippingTemplateDialogVisible"
      title="运费模板管理"
      width="900px"
      @close="handleDialogClose"
    >
      <div class="template-manager">
        <!-- 模板列表 -->
        <div class="template-list">
          <el-button type="primary" size="small" @click="handleCreateTemplate" style="margin-bottom: 16px">
            新建模板
          </el-button>

          <el-table :data="shippingTemplates" v-loading="templatesLoading" border>
            <el-table-column prop="name" label="模板名称" width="150" />
            <el-table-column label="首重" width="120">
              <template #default="{ row }">
                {{ row.baseWeightKg }}kg / {{ row.baseFee }}元
              </template>
            </el-table-column>
            <el-table-column label="续重" width="120">
              <template #default="{ row }">
                {{ row.stepWeightKg }}kg / {{ row.stepFee }}元
              </template>
            </el-table-column>
            <el-table-column label="增值服务费" width="100">
              <template #default="{ row }">
                {{ row.vasFeePerOrder }}元/单
              </template>
            </el-table-column>
            <el-table-column label="状态" width="80">
              <template #default="{ row }">
                <el-tag :type="row.isActive ? 'success' : 'info'" size="small">
                  {{ row.isActive ? '激活' : '停用' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="220">
              <template #default="{ row }">
                <el-button link type="primary" size="small" @click="handleEditTemplate(row)">编辑</el-button>
                <el-button link type="success" size="small" @click="handleActivateTemplate(row)" :disabled="row.isActive">激活</el-button>
                <el-button link type="primary" size="small" @click="handlePreviewTemplate(row)">预览</el-button>
                <el-button link type="danger" size="small" @click="handleDeleteTemplate(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>

        <!-- 编辑/创建表单 -->
        <div v-if="editingTemplate" class="template-form" style="margin-top: 24px">
          <el-divider content-position="left">{{ editingTemplate.id ? '编辑模板' : '新建模板' }}</el-divider>
          <el-form :model="editingTemplate" label-width="140px">
            <el-form-item label="模板名称">
              <el-input v-model="editingTemplate.name" placeholder="输入模板名称" style="width: 300px" />
            </el-form-item>
            <el-form-item label="首重重量（kg）">
              <el-input-number v-model="editingTemplate.baseWeightKg" :min="0.1" :step="0.1" :precision="1" style="width: 200px" />
            </el-form-item>
            <el-form-item label="首重费用（元）">
              <el-input-number v-model="editingTemplate.baseFee" :min="0" :step="1" :precision="2" style="width: 200px" />
            </el-form-item>
            <el-form-item label="续重单位（kg）">
              <el-input-number v-model="editingTemplate.stepWeightKg" :min="0.1" :step="0.1" :precision="1" style="width: 200px" />
            </el-form-item>
            <el-form-item label="续重费用（元）">
              <el-input-number v-model="editingTemplate.stepFee" :min="0" :step="1" :precision="2" style="width: 200px" />
            </el-form-item>
            <el-form-item label="增值服务费（元/单）">
              <el-input-number v-model="editingTemplate.vasFeePerOrder" :min="0" :step="1" :precision="2" style="width: 200px" />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" @click="handleSaveTemplate" :loading="savingTemplate">保存模板</el-button>
              <el-button @click="editingTemplate = null">取消</el-button>
            </el-form-item>
          </el-form>
        </div>

        <!-- 运费预览 -->
        <div v-if="previewResult" class="fee-preview" style="margin-top: 24px">
          <el-divider content-position="left">运费计算预览</el-divider>
          <el-descriptions :column="2" border>
            <el-descriptions-item label="计算结果">{{ previewResult.amountShipping }} 元</el-descriptions-item>
            <el-descriptions-item label="计费规则">{{ previewResult.ruleAppliedDescription }}</el-descriptions-item>
          </el-descriptions>
        </div>
      </div>
    </el-dialog>

    <!-- 运费预览对话框 -->
    <el-dialog v-model="previewDialogVisible" title="运费计算预览" width="500px">
      <el-form label-width="120px">
        <el-form-item label="重量（克）">
          <el-input-number v-model="previewWeight" :min="100" :step="100" :precision="0" style="width: 200px" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" @click="handleCalculatePreview">计算</el-button>
        </el-form-item>
      </el-form>
      <div v-if="previewResult" class="preview-result">
        <el-divider content-position="left">计算结果</el-divider>
        <el-alert :title="`${previewResult.amountShipping} 元`" type="success" :closable="false" />
        <p style="margin-top: 12px; color: #606266;">{{ previewResult.ruleAppliedDescription }}</p>
      </div>
    </el-dialog>

    <!-- 设备推荐配置对话框 -->
    <el-dialog
      v-model="equipmentDialogVisible"
      :title="`配置${currentEquipment?.name || ''}`"
      width="700px"
      @close="handleEquipmentDialogClose"
    >
      <el-form :model="editingEquipment" label-width="120px">
        <el-form-item label="设备名称">
          <el-input v-model="editingEquipment.name" placeholder="输入设备名称" style="width: 100%" />
        </el-form-item>

        <el-form-item label="推荐品牌">
          <el-input v-model="editingEquipment.brand" placeholder="输入推荐品牌" style="width: 100%" />
        </el-form-item>

        <el-form-item label="规格">
          <el-input v-model="editingEquipment.specification" placeholder="输入规格信息" style="width: 100%" />
        </el-form-item>

        <el-form-item label="推荐理由">
          <el-input
            v-model="editingEquipment.reason"
            type="textarea"
            :rows="3"
            placeholder="输入推荐理由"
            style="width: 100%"
          />
        </el-form-item>

        <el-form-item label="设备图片">
          <div class="image-upload-container">
            <div v-if="editingEquipment.imageUrl" class="uploaded-image">
              <el-image
                :src="editingEquipment.imageUrl"
                fit="contain"
                style="width: 200px; height: 150px; border-radius: 4px; border: 1px solid #dcdfe6;"
                :preview-src-list="[editingEquipment.imageUrl]"
              />
              <el-button type="danger" size="small" @click="handleRemoveEquipmentImage" style="margin-top: 8px">
                删除图片
              </el-button>
            </div>
            <div v-else class="upload-placeholder">
              <el-icon :size="40" color="#dcdfe6"><Picture /></el-icon>
              <div class="upload-text">点击上传设备图片</div>
              <el-button type="primary" size="small" @click="handleUploadEquipmentImage">
                选择图片
              </el-button>
            </div>
          </div>
          <div class="form-tip">建议尺寸：400×400px，支持jpg、png格式，大小不超过2MB</div>
        </el-form-item>

        <el-form-item label="购买链接类型">
          <el-radio-group v-model="editingEquipment.purchaseLinkType">
            <el-radio value="external">外部链接</el-radio>
            <el-radio value="miniprogram">小程序</el-radio>
          </el-radio-group>
        </el-form-item>

        <el-form-item label="购买链接">
          <el-input
            v-model="editingEquipment.purchaseLink"
            :placeholder="editingEquipment.purchaseLinkType === 'external' ? '输入https://开头的链接' : '输入小程序路径，如：pages/product/detail?id=xxx'"
            style="width: 100%"
          />
          <div class="form-tip">
            {{ editingEquipment.purchaseLinkType === 'external' ? '外部链接：用户点击后在浏览器中打开' : '小程序路径：用户点击后在当前小程序内跳转' }}
          </div>
        </el-form-item>

        <el-form-item>
          <el-button type="primary" @click="handleSaveEquipment" :loading="savingEquipment">保存</el-button>
          <el-button @click="equipmentDialogVisible = false">取消</el-button>
        </el-form-item>
      </el-form>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { Picture } from '@element-plus/icons-vue'
import {
  globalConfigApi,
  type GlobalConfig,
  type EquipmentRecommendation,
  type PackagingDeductionConfig,
  type PackagingIngredientOption,
} from '@/api/globalConfig'
import { shippingTemplateApi, type ShippingTemplate, type CreateShippingTemplateDto, type ShippingFeeResult } from '@/api/shippingTemplates'

const formRef = ref<FormInstance>()
const loading = ref(false)
const saving = ref(false)

// 运费模板相关状态
const shippingTemplates = ref<ShippingTemplate[]>([])
const templatesLoading = ref(false)
const shippingTemplateDialogVisible = ref(false)
type EditableShippingTemplate = CreateShippingTemplateDto & { id?: string }
const editingTemplate = ref<EditableShippingTemplate | null>(null)
const savingTemplate = ref(false)
const previewDialogVisible = ref(false)
const previewWeight = ref(1000)
const previewResult = ref<ShippingFeeResult | null>(null)
const currentPreviewTemplateId = ref<string | null>(null)

// 设备推荐相关状态
const equipmentDialogVisible = ref(false)
const savingEquipment = ref(false)
const currentEquipment = ref<{ id: string; name: string } | null>(null)
const editingEquipment = ref<EquipmentRecommendation>({
  id: '',
  name: '',
  brand: '',
  specification: '',
  reason: '',
  imageUrl: null,
  purchaseLinkType: 'external',
  purchaseLink: '',
})

const defaultEquipments = [
  { id: 'meat-grinder', name: '绞肉机' },
  { id: 'blender', name: '搅拌机' },
  { id: 'grinder', name: '研磨机' },
  { id: 'vacuum-sealer', name: '真空机' },
  { id: 'vacuum-bag', name: '真空袋' },
]

const toNullableSpecG = (val?: number | string | null): number | null => {
  if (val === null || val === undefined || val === '') return null
  const num = Number(val)
  return Number.isFinite(num) ? Math.floor(num) : null
}

const formatTierRange = (minSpecG?: number | null, maxSpecG?: number | null) => {
  const min = toNullableSpecG(minSpecG)
  const max = toNullableSpecG(maxSpecG)
  if (min === null && max === null) return '全部规格'
  if (min === null && max !== null) return `小于 ${max}g`
  if (min !== null && max === null) return `${min}g 及以上`
  if (Number.isInteger(min) && Number.isInteger(max) && (max as number) - (min as number) >= 1) {
    return `${min}g ～ ${(max as number) - 1}g`
  }
  return `${min}g ～ <${max}g`
}

const createDefaultPkgConfig = (): PackagingDeductionConfig => ({
  freshProductionEnabled: true,
  freshShippingEnabled: true,
  supplementShippingEnabled: true,
  vacuumBagTiers: [
    { key: 'lt70', label: '小于 70g', minSpecG: null, maxSpecG: 70, vacuumBagIngredientId: null, bagsPerZipAndLabel: 20 },
    { key: '70_119', label: '70g ～ 119g', minSpecG: 70, maxSpecG: 120, vacuumBagIngredientId: null, bagsPerZipAndLabel: 10 },
    { key: '120_199', label: '120g ～ 199g', minSpecG: 120, maxSpecG: 200, vacuumBagIngredientId: null, bagsPerZipAndLabel: 5 },
    { key: 'gte200', label: '200g 及以上', minSpecG: 200, maxSpecG: null, vacuumBagIngredientId: null, bagsPerZipAndLabel: 3 },
  ],
  freshZipBagIngredientId: null,
  freshLabelsPerZipBag: 1,
  boxPairings: [],
  supplementPouchTiers: {
    small6x8IngredientId: null,
    medium8x11IngredientId: null,
    large10x15IngredientId: null,
  },
  supplementLabelIngredientId: null,
  supplementZipBagIngredientId: null,
  supplementDesiccantIngredientId: null,
  supplementBoxIngredientId: null,
  supplementIcePacksPerBox: 2,
})

const packagingOptionsLoading = ref(false)
const packagingIngredients = ref<PackagingIngredientOption[]>([])
const packagingSuggestions = ref<{
  defaultProductLabelId: string | null
  defaultIcePackId: string | null
  packagingDeductionConfig: PackagingDeductionConfig
} | null>(null)

const foamBoxOptions = computed(() => {
  const boxes = packagingIngredients.value.filter((item) => item.name.includes('泡沫箱'))
  return boxes.length > 0 ? boxes : packagingIngredients.value
})

const thermalBagOptions = computed(() => {
  const bags = packagingIngredients.value.filter((item) => item.name.includes('保温袋'))
  return bags.length > 0 ? bags : packagingIngredients.value
})

const formatPackagingOption = (item: PackagingIngredientOption) => {
  const parts = [item.name]
  if (item.productModel) parts.push(item.productModel)
  if (item.brand) parts.push(item.brand)
  return parts.join(' · ')
}

const form = ref<GlobalConfig>({
  id: 'singleton',
  laborHourlyRate: 30.0,
  minOrderWeightG: 1000,
  autoDeductInventoryOnProduction: true,
  packagingDeductionEnabled: false,
  packagingDeductionConfig: createDefaultPkgConfig(),
  dailyNetOrderingEnabled: false,
  inventoryNetShadowEnabled: false,
  defaultBatchCapacityG: 5000,
  minPotWeightG: 2000,
  targetMargin: 0.4,
  overheadCostPerKg: 2.0,
  targetBatchUtilization: 0.8,
  supplementLossRate: 1.05,
  productionLossRate: 1.07,
  cycle15DiscountRate: 0.98,
  cycle30DiscountRate: 0.95,
  ingredientPriceAutoApproveThreshold: 0.08,
  defaultProductLabelId: null,
  defaultIcePackId: null,
  defaultShippingTemplateId: null,
  packageExampleImageUrl: null,
  shippingCompanyLogoUrl: null,
  homeHeaderBgImageUrl: null,
  diySheetHeaderBgImageUrl: null,
  paymentTimeoutMinutes: 30,
  equipmentRecommendations: null,
  vaccineFeatureEnabled: true,
  vaccineFeatureNotice: null,
  wechatTemplateVaccineReminder: null,
  wechatTemplateFollowUpReminder: null,
  wechatTemplateWeightReminder: null,
})

const pkgConfig = computed<PackagingDeductionConfig>(() => {
  if (!form.value.packagingDeductionConfig) {
    form.value.packagingDeductionConfig = createDefaultPkgConfig()
  }
  return form.value.packagingDeductionConfig
})

const livePackagingIssues = computed(() => {
  const validIds = new Set(packagingIngredients.value.map((item) => item.id))
  const cfg = pkgConfig.value
  const missing = (id?: string | null) => !id || (validIds.size > 0 && !validIds.has(id))
  const list: Array<{ label: string; message: string }> = []

  // 单袋规格区间连续性与合法性校验
  const tiers = cfg.vacuumBagTiers || []
  if (tiers.length === 0) {
    list.push({ label: '单袋规格区间', message: '至少需要配置 1 个规格档位' })
  } else {
    const sorted = tiers
      .map((t) => ({
        ...t,
        minSpecG: toNullableSpecG(t.minSpecG),
        maxSpecG: toNullableSpecG(t.maxSpecG),
      }))
      .sort((a, b) => {
        const aMin = a.minSpecG ?? -Infinity
        const bMin = b.minSpecG ?? -Infinity
        if (aMin !== bMin) return aMin - bMin
        return (a.maxSpecG ?? Infinity) - (b.maxSpecG ?? Infinity)
      })
    for (const tier of sorted) {
      const rangeLabel = formatTierRange(tier.minSpecG, tier.maxSpecG)
      if (tier.minSpecG !== null && tier.maxSpecG !== null && tier.minSpecG >= tier.maxSpecG) {
        list.push({
          label: `单袋规格区间（${rangeLabel}）`,
          message: `最小克数（${tier.minSpecG}g）必须小于最大克数（${tier.maxSpecG}g）`,
        })
      }
      if (missing(tier.vacuumBagIngredientId)) {
        list.push({ label: `食品真空袋（${rangeLabel}）`, message: '未选择对应真空袋档案' })
      }
    }
    const first = sorted[0]!
    if (first.minSpecG !== null && first.minSpecG > 0) {
      list.push({
        label: '单袋规格区间',
        message: `最小档位从 ${first.minSpecG}g 起，0g ～ ${first.minSpecG - 1}g 存在空档（建议第一档最小克数留空）`,
      })
    }
    const last = sorted[sorted.length - 1]!
    if (last.maxSpecG !== null) {
      list.push({
        label: '单袋规格区间',
        message: `最大档位止于 ${last.maxSpecG}g，${last.maxSpecG}g 及以上存在空档（建议最后一档最大克数留空）`,
      })
    }
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1]!
      const curr = sorted[i]!
      const prevLabel = formatTierRange(prev.minSpecG, prev.maxSpecG)
      const currLabel = formatTierRange(curr.minSpecG, curr.maxSpecG)
      if (prev.maxSpecG === null || curr.minSpecG === null || curr.minSpecG < prev.maxSpecG) {
        list.push({
          label: '单袋规格区间重叠',
          message: `「${prevLabel}」与「${currLabel}」存在重叠`,
        })
      } else if (curr.minSpecG > prev.maxSpecG) {
        list.push({
          label: '单袋规格区间空档',
          message: `${prev.maxSpecG}g ～ ${curr.minSpecG - 1}g 存在空档，没有匹配档位`,
        })
      }
    }
  }
  if (missing(cfg.freshZipBagIngredientId)) {
    list.push({ label: '鲜食自封袋（20×30cm）', message: '未选择档案' })
  }
  if (missing(form.value.defaultProductLabelId)) {
    list.push({ label: '产品标签（70×100mm）', message: '未选择档案' })
  }
  if (missing(form.value.defaultIcePackId)) {
    list.push({ label: '默认冰袋', message: '未选择档案' })
  }
  if (!cfg.boxPairings || cfg.boxPairings.length === 0) {
    list.push({ label: '泡沫箱配套表', message: '未配置泡沫箱与冰袋配套' })
  }
  if (missing(cfg.supplementPouchTiers?.small6x8IngredientId)) {
    list.push({ label: '6×8cm 补剂铝箔袋', message: '未选择档案' })
  }
  if (missing(cfg.supplementPouchTiers?.medium8x11IngredientId)) {
    list.push({ label: '8×11cm 补剂铝箔袋', message: '未选择档案' })
  }
  if (missing(cfg.supplementPouchTiers?.large10x15IngredientId)) {
    list.push({ label: '10×15cm 补剂铝箔袋', message: '未选择档案' })
  }
  if (missing(cfg.supplementLabelIngredientId)) {
    list.push({ label: '补剂标签（40×60mm）', message: '未选择档案' })
  }
  if (missing(cfg.supplementZipBagIngredientId)) {
    list.push({ label: '补剂自封袋（10×20cm）', message: '未选择档案' })
  }
  if (missing(cfg.supplementDesiccantIngredientId)) {
    list.push({ label: '干燥剂', message: '未选择档案' })
  }
  if (missing(cfg.supplementBoxIngredientId)) {
    list.push({ label: '补剂默认外箱（6 号泡沫箱）', message: '未选择档案' })
  }
  return list
})

const loadPackagingOptions = async () => {
  packagingOptionsLoading.value = true
  try {
    const res = await globalConfigApi.getPackagingOptions()
    packagingIngredients.value = res.ingredients || []
    packagingSuggestions.value = res.suggestions || null
  } catch (error) {
    console.error('加载包材档案选项失败', error)
  } finally {
    packagingOptionsLoading.value = false
  }
}

const handleAutoMatchPackaging = async () => {
  if (!packagingSuggestions.value) {
    await loadPackagingOptions()
  }
  const sug = packagingSuggestions.value
  if (!sug) {
    ElMessage.warning('暂未加载到包材档案，请刷新重试')
    return
  }
  const cur = pkgConfig.value
  const next = sug.packagingDeductionConfig
  form.value.defaultProductLabelId =
    form.value.defaultProductLabelId || sug.defaultProductLabelId
  form.value.defaultIcePackId =
    form.value.defaultIcePackId || sug.defaultIcePackId
  form.value.packagingDeductionConfig = {
    ...cur,
    freshLabelsPerZipBag: cur.freshLabelsPerZipBag ?? 1,
    vacuumBagTiers:
      cur.vacuumBagTiers.length > 0
        ? cur.vacuumBagTiers.map((tier, idx) => {
            const matchedSug =
              next.vacuumBagTiers.find((t) => t.key === tier.key) ??
              next.vacuumBagTiers[idx]
            return {
              ...tier,
              label: formatTierRange(tier.minSpecG, tier.maxSpecG),
              vacuumBagIngredientId:
                tier.vacuumBagIngredientId ||
                matchedSug?.vacuumBagIngredientId ||
                null,
              bagsPerZipAndLabel:
                tier.bagsPerZipAndLabel ||
                matchedSug?.bagsPerZipAndLabel ||
                10,
            }
          })
        : next.vacuumBagTiers,
    freshZipBagIngredientId:
      cur.freshZipBagIngredientId || next.freshZipBagIngredientId,
    boxPairings:
      cur.boxPairings.length > 0 ? cur.boxPairings : next.boxPairings,
    supplementPouchTiers: {
      small6x8IngredientId:
        cur.supplementPouchTiers.small6x8IngredientId ||
        next.supplementPouchTiers.small6x8IngredientId,
      medium8x11IngredientId:
        cur.supplementPouchTiers.medium8x11IngredientId ||
        next.supplementPouchTiers.medium8x11IngredientId,
      large10x15IngredientId:
        cur.supplementPouchTiers.large10x15IngredientId ||
        next.supplementPouchTiers.large10x15IngredientId,
    },
    supplementLabelIngredientId:
      cur.supplementLabelIngredientId || next.supplementLabelIngredientId,
    supplementZipBagIngredientId:
      cur.supplementZipBagIngredientId || next.supplementZipBagIngredientId,
    supplementDesiccantIngredientId:
      cur.supplementDesiccantIngredientId ||
      next.supplementDesiccantIngredientId,
    supplementBoxIngredientId:
      cur.supplementBoxIngredientId || next.supplementBoxIngredientId,
    supplementIcePacksPerBox:
      cur.supplementIcePacksPerBox ?? next.supplementIcePacksPerBox,
  }
  ElMessage.success('已按现有包材档案自动填充空白项，请核对后点击底部「保存配置」')
}

const freshPreviewSpecG = ref(100)
const freshPreviewBags = ref(12)

const getPackagingNameById = (id?: string | null, fallback = '未绑定档案') => {
  if (!id) return fallback
  const found = packagingIngredients.value.find((item) => item.id === id)
  return found ? formatPackagingOption(found) : fallback
}

const freshPreviewResult = computed(() => {
  const tiers = pkgConfig.value.vacuumBagTiers || []
  if (tiers.length === 0) return null
  const specG = Math.max(1, Math.floor(Number(freshPreviewSpecG.value) || 1))
  const bags = Math.max(1, Math.floor(Number(freshPreviewBags.value) || 1))
  const sorted = tiers
    .map((t) => ({
      ...t,
      minSpecG: toNullableSpecG(t.minSpecG),
      maxSpecG: toNullableSpecG(t.maxSpecG),
    }))
    .sort((a, b) => {
      const aMin = a.minSpecG ?? -Infinity
      const bMin = b.minSpecG ?? -Infinity
      if (aMin !== bMin) return aMin - bMin
      return (a.maxSpecG ?? Infinity) - (b.maxSpecG ?? Infinity)
    })
  const matched =
    sorted.find(
      (t) =>
        (t.minSpecG === null || specG >= t.minSpecG) &&
        (t.maxSpecG === null || specG < t.maxSpecG),
    ) ??
    sorted.find((t) => t.maxSpecG === null || specG < t.maxSpecG) ??
    sorted[sorted.length - 1]!
  const bagsPerZip = Math.max(1, Math.floor(Number(matched.bagsPerZipAndLabel) || 1))
  const labelsPerZip = Math.max(0, Math.floor(Number(pkgConfig.value.freshLabelsPerZipBag ?? 1)))
  const zipBagCount = Math.ceil(bags / bagsPerZip)
  const labelCount = zipBagCount * labelsPerZip

  return {
    tierLabel: formatTierRange(matched.minSpecG, matched.maxSpecG),
    vacuumBagName: getPackagingNameById(matched.vacuumBagIngredientId, '未选真空袋'),
    vacuumBagCount: bags,
    zipBagName: getPackagingNameById(pkgConfig.value.freshZipBagIngredientId, '未选鲜食自封袋'),
    zipBagCount,
    bagsPerZip,
    labelName: getPackagingNameById(form.value.defaultProductLabelId, '未选产品标签'),
    labelCount,
    labelsPerZip,
  }
})

const refreshTierLabel = (row: { minSpecG: number | null; maxSpecG: number | null; label: string }) => {
  row.minSpecG = toNullableSpecG(row.minSpecG)
  row.maxSpecG = toNullableSpecG(row.maxSpecG)
  row.label = formatTierRange(row.minSpecG, row.maxSpecG)
}

const addVacuumBagTier = () => {
  const tiers = pkgConfig.value.vacuumBagTiers
  const last = tiers[tiers.length - 1]
  const nextMin = last?.maxSpecG ?? (last?.minSpecG ? last.minSpecG + 50 : 200)
  tiers.push({
    key: `tier_${Date.now()}`,
    label: formatTierRange(nextMin, null),
    minSpecG: nextMin,
    maxSpecG: null,
    vacuumBagIngredientId: null,
    bagsPerZipAndLabel: 3,
  })
}

const removeVacuumBagTier = (index: number) => {
  if (pkgConfig.value.vacuumBagTiers.length <= 1) return
  pkgConfig.value.vacuumBagTiers.splice(index, 1)
}

const resetDefaultVacuumBagTiers = () => {
  const defaults = createDefaultPkgConfig().vacuumBagTiers
  const sugTiers = packagingSuggestions.value?.packagingDeductionConfig?.vacuumBagTiers || []
  pkgConfig.value.vacuumBagTiers = defaults.map((def) => {
    const sug = sugTiers.find((t) => t.key === def.key)
    const cur = pkgConfig.value.vacuumBagTiers.find((t) => t.key === def.key)
    return {
      ...def,
      vacuumBagIngredientId: cur?.vacuumBagIngredientId || sug?.vacuumBagIngredientId || null,
    }
  })
  ElMessage.success('已恢复默认 4 档规格区间（70g / 120g / 200g）')
}

const addBoxPairing = () => {
  pkgConfig.value.boxPairings.push({
    boxIngredientId: '',
    thermalBagIngredientId: null,
    icePacks: 3,
  })
}

const removeBoxPairing = (index: number) => {
  pkgConfig.value.boxPairings.splice(index, 1)
}

const rules: FormRules = {
  laborHourlyRate: [
    { required: true, message: '请输入人工时薪', trigger: 'blur' },
    { type: 'number', min: 0, message: '不能小于0', trigger: 'blur' },
  ],
  targetMargin: [
    { required: true, message: '请输入目标利润率', trigger: 'blur' },
    { type: 'number', min: 0, max: 1, message: '范围0-1之间', trigger: 'blur' },
  ],
  overheadCostPerKg: [
    { required: true, message: '请输入间接成本', trigger: 'blur' },
    { type: 'number', min: 0, message: '不能小于0', trigger: 'blur' },
  ],
  ingredientPriceAutoApproveThreshold: [
    { required: true, message: '请输入自动审核阈值', trigger: 'blur' },
    { type: 'number', min: 0, max: 1, message: '范围0-1之间', trigger: 'blur' },
  ],
  defaultBatchCapacityG: [
    { required: true, message: '请输入默认批次产能', trigger: 'blur' },
    { type: 'number', min: 0, message: '不能小于0', trigger: 'blur' },
  ],
  targetBatchUtilization: [
    { required: true, message: '请输入目标批次利用率', trigger: 'blur' },
    { type: 'number', min: 0, max: 1, message: '范围0-1之间', trigger: 'blur' },
  ],
  supplementLossRate: [
    { required: true, message: '请输入补充剂损耗率', trigger: 'blur' },
    { type: 'number', min: 1, message: '不能小于1', trigger: 'blur' },
  ],
  productionLossRate: [
    { required: true, message: '请输入内部生产损耗系数', trigger: 'blur' },
    { type: 'number', min: 1, max: 2, message: '范围1-2之间', trigger: 'blur' },
  ],
  minOrderWeightG: [
    { required: true, message: '请输入最小订单重量', trigger: 'blur' },
    { type: 'number', min: 100, message: '不能小于100克', trigger: 'blur' },
  ],
  cycle15DiscountRate: [
    { required: true, message: '请输入15天装折扣率', trigger: 'blur' },
    { type: 'number', min: 0.5, max: 1, message: '范围0.50-1.00之间', trigger: 'blur' },
  ],
  cycle30DiscountRate: [
    { required: true, message: '请输入30天装折扣率', trigger: 'blur' },
    { type: 'number', min: 0.5, max: 1, message: '范围0.50-1.00之间', trigger: 'blur' },
  ],
  paymentTimeoutMinutes: [
    { required: true, message: '请输入支付超时时间', trigger: 'blur' },
    { type: 'number', min: 5, max: 180, message: '范围5-180分钟之间', trigger: 'blur' },
  ],
}

// Load configuration
const loadConfig = async () => {
  loading.value = true
  try {
    const data = await globalConfigApi.get()
    // 内部生产损耗系数：老后端还没有这个字段时按 1.07 兜底，避免输入框空着
    form.value = {
      ...form.value,
      ...data,
      packagingDeductionConfig: {
        ...createDefaultPkgConfig(),
        ...(data?.packagingDeductionConfig || {}),
        vacuumBagTiers:
          data?.packagingDeductionConfig?.vacuumBagTiers?.length
            ? data.packagingDeductionConfig.vacuumBagTiers
            : createDefaultPkgConfig().vacuumBagTiers,
        boxPairings: data?.packagingDeductionConfig?.boxPairings ?? [],
        supplementPouchTiers: {
          ...createDefaultPkgConfig().supplementPouchTiers,
          ...(data?.packagingDeductionConfig?.supplementPouchTiers || {}),
        },
      },
      productionLossRate: Number(data?.productionLossRate ?? 1.07),
      cycle15DiscountRate: Number(data?.cycle15DiscountRate ?? 0.98),
      cycle30DiscountRate: Number(data?.cycle30DiscountRate ?? 0.95),
      vaccineFeatureEnabled: data?.vaccineFeatureEnabled !== false,
      vaccineFeatureNotice: data?.vaccineFeatureNotice ?? null,
      wechatTemplateVaccineReminder: data?.wechatTemplateVaccineReminder ?? null,
      wechatTemplateFollowUpReminder: data?.wechatTemplateFollowUpReminder ?? null,
      wechatTemplateWeightReminder: data?.wechatTemplateWeightReminder ?? null,
    }
  } catch (error) {
    ElMessage.error('加载配置失败')
    console.error(error)
  } finally {
    loading.value = false
  }
}

// Save configuration
const handleSubmit = async () => {
  if (!formRef.value) return

  await formRef.value.validate(async (valid) => {
    if (!valid) return

    // 保存前统一把清空的最小/最大克数归一化为 null（避免 undefined 被 JSON 丢弃导致后端回弹旧默认值）
    if (form.value.packagingDeductionConfig?.vacuumBagTiers) {
      form.value.packagingDeductionConfig.vacuumBagTiers =
        form.value.packagingDeductionConfig.vacuumBagTiers.map((tier) => {
          const minSpecG = toNullableSpecG(tier.minSpecG)
          const maxSpecG = toNullableSpecG(tier.maxSpecG)
          return {
            ...tier,
            minSpecG,
            maxSpecG,
            label: formatTierRange(minSpecG, maxSpecG),
          }
        })

      // 任何时候都拦截「最小克数 >= 最大克数」的矛盾区间
      const invalidRange = form.value.packagingDeductionConfig.vacuumBagTiers.find(
        (t) => t.minSpecG !== null && t.maxSpecG !== null && t.minSpecG >= t.maxSpecG,
      )
      if (invalidRange) {
        ElMessage.error(
          `单袋规格区间有误：最小克数（${invalidRange.minSpecG}g）必须小于最大克数（${invalidRange.maxSpecG}g）`,
        )
        return
      }

      // 开启自动扣减且开启鲜食生产完工扣内包装时，拦截重叠/空档区间
      if (
        form.value.packagingDeductionEnabled &&
        form.value.packagingDeductionConfig.freshProductionEnabled
      ) {
        const rangeIssue = livePackagingIssues.value.find(
          (i) => i.label.includes('单袋规格区间'),
        )
        if (rangeIssue) {
          ElMessage.error(`单袋规格区间存在冲突，请先修正：${rangeIssue.message}`)
          return
        }
      }
    }

    saving.value = true
    try {
      await globalConfigApi.update(form.value)
      ElMessage.success('配置保存成功')
      await loadConfig()
    } catch (error: any) {
      ElMessage.error(error?.response?.data?.message || error?.message || '保存配置失败')
      console.error(error)
    } finally {
      saving.value = false
    }
  })
}

// Reset form
const handleReset = () => {
  loadConfig()
  ElMessage.info('已重置为服务器配置')
}

// 上传食品真空袋示例图
const handleUploadPackageImage = () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png'

  input.onchange = async (e: Event) => {
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]
    if (!file) return

    // 验证文件大小
    if (file.size > 2 * 1024 * 1024) {
      ElMessage.error('图片大小不能超过2MB')
      return
    }

    // 验证文件类型
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      ElMessage.error('只支持JPG和PNG格式')
      return
    }

    try {
      // 使用 globalConfigApi 上传（带认证）
      const result = await globalConfigApi.uploadPackageImage(file)

      // 上传成功后，先更新表单，然后自动保存到数据库
      form.value.packageExampleImageUrl = result.url

      // 自动保存到全局配置
      await globalConfigApi.update({ packageExampleImageUrl: result.url })

      ElMessage.success('图片上传并保存成功')
    } catch (error: any) {
      console.error('Upload error:', error)
      ElMessage.error(error.message || '上传失败')
    }
  }

  input.click()
}

// 删除食品真空袋示例图
const handleRemovePackageImage = () => {
  ElMessageBox.confirm('确定要删除这张图片吗？', '提示', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    type: 'warning',
  }).then(() => {
    form.value.packageExampleImageUrl = null
    ElMessage.success('已删除')
  }).catch(() => {
    // 用户取消
  })
}

// 上传快递公司logo
const handleUploadShippingLogo = () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png'

  input.onchange = async (e: Event) => {
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]
    if (!file) return

    // 验证文件大小
    if (file.size > 2 * 1024 * 1024) {
      ElMessage.error('图片大小不能超过2MB')
      return
    }

    // 验证文件类型
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      ElMessage.error('只支持JPG和PNG格式')
      return
    }

    try {
      // 使用 globalConfigApi 上传（带认证）
      const result = await globalConfigApi.uploadShippingLogo(file)

      // 上传成功后，先更新表单，然后自动保存到数据库
      form.value.shippingCompanyLogoUrl = result.url

      // 自动保存到全局配置
      await globalConfigApi.update({ shippingCompanyLogoUrl: result.url })

      ElMessage.success('logo上传并保存成功')
    } catch (error: any) {
      console.error('Upload error:', error)
      ElMessage.error(error.message || '上传失败')
    }
  }

  input.click()
}

// 删除快递公司logo
const handleRemoveShippingLogo = () => {
  ElMessageBox.confirm('确定要删除这张图片吗？', '提示', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    type: 'warning',
  }).then(() => {
    form.value.shippingCompanyLogoUrl = null
    ElMessage.success('已删除')
  }).catch(() => {
    // 用户取消
  })
}

// 上传首页头部背景图
const handleUploadHomeHeaderBg = () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png,image/webp'

  input.onchange = async (e: Event) => {
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]
    if (!file) return

    // 验证文件大小
    if (file.size > 5 * 1024 * 1024) {
      ElMessage.error('图片大小不能超过5MB')
      return
    }

    // 验证文件类型
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      ElMessage.error('只支持JPG、PNG和WebP格式')
      return
    }

    try {
      const result = await globalConfigApi.uploadHomeHeaderBg(file)
      form.value.homeHeaderBgImageUrl = result.url
      await globalConfigApi.update({ homeHeaderBgImageUrl: result.url })
      ElMessage.success('背景图上传并保存成功')
    } catch (error: any) {
      console.error('Upload error:', error)
      ElMessage.error(error.message || '上传失败')
    }
  }

  input.click()
}

// 删除首页头部背景图
const handleRemoveHomeHeaderBg = () => {
  ElMessageBox.confirm('确定要删除背景图吗？删除后将恢复默认紫色渐变。', '提示', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    type: 'warning',
  }).then(() => {
    form.value.homeHeaderBgImageUrl = null
    ElMessage.success('已删除')
  }).catch(() => {
    // 用户取消
  })
}

// 上传DIY制作单头部背景图
const handleUploadDiySheetHeaderBg = () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png'

  input.onchange = async (e: Event) => {
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]
    if (!file) return

    if (file.size > 2 * 1024 * 1024) {
      ElMessage.error('图片大小不能超过2MB')
      return
    }

    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      ElMessage.error('只支持JPG和PNG格式')
      return
    }

    try {
      const result = await globalConfigApi.uploadDiySheetHeaderBg(file)
      await globalConfigApi.update({ diySheetHeaderBgImageUrl: result.url })
      form.value.diySheetHeaderBgImageUrl = result.url
      ElMessage.success('DIY制作单背景图上传并保存成功')
    } catch (error: any) {
      console.error('Upload error:', error)
      ElMessage.error(error.message || '上传失败')
    }
  }

  input.click()
}

// 删除DIY制作单头部背景图
const handleRemoveDiySheetHeaderBg = () => {
  ElMessageBox.confirm('确定要删除制作单背景图吗？删除后将恢复默认渐变背景。', '提示', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    type: 'warning',
  }).then(async () => {
    try {
      await globalConfigApi.update({ diySheetHeaderBgImageUrl: null })
      form.value.diySheetHeaderBgImageUrl = null
      ElMessage.success('已删除')
    } catch (error: any) {
      console.error('Remove error:', error)
      ElMessage.error(error.message || '删除失败')
    }
  }).catch(() => {
    // 用户取消
  })
}

// 运费模板管理相关函数
const loadShippingTemplates = async () => {
  templatesLoading.value = true
  try {
    shippingTemplates.value = await shippingTemplateApi.list()
  } catch (error) {
    ElMessage.error('加载运费模板失败')
    console.error(error)
  } finally {
    templatesLoading.value = false
  }
}

const showShippingTemplateDialog = () => {
  shippingTemplateDialogVisible.value = true
  loadShippingTemplates()
}

const handleDialogClose = () => {
  editingTemplate.value = null
  previewResult.value = null
}

const handleCreateTemplate = () => {
  editingTemplate.value = {
    name: '',
    baseWeightKg: 1.0,
    baseFee: 10,
    stepWeightKg: 1.0,
    stepFee: 5,
    vasFeePerOrder: 2,
    isActive: false,
  }
}

const handleEditTemplate = (template: ShippingTemplate) => {
  editingTemplate.value = {
    id: template.id,
    name: template.name,
    baseWeightKg: template.baseWeightKg,
    baseFee: template.baseFee,
    stepWeightKg: template.stepWeightKg,
    stepFee: template.stepFee,
    vasFeePerOrder: template.vasFeePerOrder,
    isActive: template.isActive,
  }
}

const handleSaveTemplate = async () => {
  if (!editingTemplate.value) return

  savingTemplate.value = true
  try {
    if (editingTemplate.value.id) {
      await shippingTemplateApi.update(editingTemplate.value.id, editingTemplate.value)
    } else {
      await shippingTemplateApi.create(editingTemplate.value as CreateShippingTemplateDto)
    }
    ElMessage.success('模板保存成功')
    editingTemplate.value = null
    await loadShippingTemplates()
  } catch (error) {
    ElMessage.error('保存模板失败')
    console.error(error)
  } finally {
    savingTemplate.value = false
  }
}

const handleDeleteTemplate = async (template: ShippingTemplate) => {
  try {
    await ElMessageBox.confirm('确定要删除该运费模板吗？', '提示', { type: 'warning' })
    await shippingTemplateApi.delete(template.id)
    ElMessage.success('模板删除成功')
    await loadShippingTemplates()
  } catch (error) {
    if (error !== 'cancel') {
      ElMessage.error('删除模板失败')
      console.error(error)
    }
  }
}

const handleActivateTemplate = async (template: ShippingTemplate) => {
  try {
    await shippingTemplateApi.activate(template.id)
    // 后端在激活时会把「默认运费模板」同步成它；表单也要跟上，
    // 否则下一次保存会带着旧的（已被停用的）默认模板被校验拦住。
    form.value.defaultShippingTemplateId = template.id
    ElMessage.success('模板激活成功')
    await loadShippingTemplates()
  } catch (error) {
    ElMessage.error('激活模板失败')
    console.error(error)
  }
}

const handlePreviewTemplate = (template: ShippingTemplate) => {
  currentPreviewTemplateId.value = template.id
  previewWeight.value = 1000
  previewResult.value = null
  previewDialogVisible.value = true
}

const handleCalculatePreview = async () => {
  if (!currentPreviewTemplateId.value) return

  try {
    previewResult.value = await shippingTemplateApi.preview({
      templateId: currentPreviewTemplateId.value,
      totalWeightG: previewWeight.value,
    })
  } catch (error) {
    ElMessage.error('计算预览失败')
    console.error(error)
  }
}

// 设备推荐相关函数
const handleEditEquipment = (equipmentId: string) => {
  const equipment = defaultEquipments.find(e => e.id === equipmentId)
  if (!equipment) return

  currentEquipment.value = equipment

  // 查找已保存的配置
  const savedConfig = form.value.equipmentRecommendations?.find(r => r.id === equipmentId)

  editingEquipment.value = {
    id: equipmentId,
    name: equipment.name,
    brand: savedConfig?.brand || '',
    specification: savedConfig?.specification || '',
    reason: savedConfig?.reason || '',
    imageUrl: savedConfig?.imageUrl || null,
    purchaseLinkType: savedConfig?.purchaseLinkType || 'external',
    purchaseLink: savedConfig?.purchaseLink || '',
  }

  equipmentDialogVisible.value = true
}

const handleEquipmentDialogClose = () => {
  editingEquipment.value = {
    id: '',
    name: '',
    brand: '',
    specification: '',
    reason: '',
    imageUrl: null,
    purchaseLinkType: 'external',
    purchaseLink: '',
  }
  currentEquipment.value = null
}

const handleSaveEquipment = async () => {
  if (!editingEquipment.value.name) {
    ElMessage.warning('请输入设备名称')
    return
  }

  savingEquipment.value = true
  try {
    // 获取当前的设备推荐列表
    let recommendations = form.value.equipmentRecommendations || []

    // 查找并更新或添加新配置
    const existingIndex = recommendations.findIndex(r => r.id === editingEquipment.value.id)
    if (existingIndex >= 0) {
      recommendations[existingIndex] = { ...editingEquipment.value }
    } else {
      recommendations.push({ ...editingEquipment.value })
    }

    // 保存到全局配置
    await globalConfigApi.update({ equipmentRecommendations: recommendations })

    // 更新本地表单
    form.value.equipmentRecommendations = recommendations

    ElMessage.success('设备配置保存成功')
    equipmentDialogVisible.value = false
  } catch (error) {
    ElMessage.error('保存设备配置失败')
    console.error(error)
  } finally {
    savingEquipment.value = false
  }
}

const handleUploadEquipmentImage = () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/jpeg,image/png'

  input.onchange = async (e: Event) => {
    const target = e.target as HTMLInputElement
    const file = target.files?.[0]
    if (!file) return

    // 验证文件大小
    if (file.size > 2 * 1024 * 1024) {
      ElMessage.error('图片大小不能超过2MB')
      return
    }

    // 验证文件类型
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      ElMessage.error('只支持JPG和PNG格式')
      return
    }

    try {
      // 上传到临时路径（实际项目中需要调用专门的图片上传接口）
      const result = await globalConfigApi.uploadPackageImage(file)
      editingEquipment.value.imageUrl = result.url
      ElMessage.success('图片上传成功')
    } catch (error: any) {
      console.error('Upload error:', error)
      ElMessage.error(error.message || '上传失败')
    }
  }

  input.click()
}

const handleRemoveEquipmentImage = () => {
  editingEquipment.value.imageUrl = null
  ElMessage.success('已删除图片')
}

onMounted(() => {
  loadConfig()
  loadPackagingOptions()
  loadShippingTemplates()
})
</script>

<style scoped>
.global-config-page {
  padding: 20px;
}

.page-header {
  margin-bottom: 20px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.page-header h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
}

.config-card {
  max-width: 1020px;
}

.pkg-master-row {
  display: flex;
  align-items: center;
  gap: 16px;
}

.pkg-sub-switches {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pkg-switch-item {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  color: #303133;
}

.pkg-issue-list {
  font-size: 12px;
  line-height: 1.7;
  margin-top: 4px;
}

.pkg-section-box {
  margin: 12px 0 20px;
  padding: 16px 18px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fafafa;
}

.pkg-section-title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 6px;
}

.pkg-section-desc {
  font-size: 12px;
  line-height: 1.6;
  color: #606266;
  margin-bottom: 14px;
}

.pkg-table {
  margin-bottom: 14px;
}

.pkg-inline-num {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.pkg-sub-item {
  margin-bottom: 14px;
}

.pkg-range-edit {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pkg-range-sep {
  color: #909399;
}

.pkg-range-preview {
  margin-top: 4px;
  font-size: 12px;
  color: #606266;
}

.pkg-range-hint {
  font-size: 12px;
  color: #909399;
}

.pkg-ratio-summary {
  font-size: 12px;
  font-weight: 600;
  color: #303133;
}

.pkg-tier-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
}

.pkg-preview-box {
  margin-top: 8px;
  padding: 12px 14px;
  border-radius: 6px;
  background: #f0f9eb;
  border: 1px solid #c2e7b0;
}

.pkg-preview-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.pkg-preview-title {
  font-size: 13px;
  font-weight: 600;
  color: #2f6f23;
}

.pkg-preview-inputs {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #303133;
}

.pkg-preview-result {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13px;
  color: #303133;
}

.pkg-preview-k {
  color: #606266;
}

.form-tip {
  margin-left: 12px;
  font-size: 13px;
  color: #909399;
}

:deep(.el-divider__text) {
  font-weight: 600;
  color: #409eff;
}

/* 图片上传样式 */
.image-upload-container {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.uploaded-image {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.upload-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px;
  border: 2px dashed #dcdfe6;
  border-radius: 6px;
  background-color: #fafafa;
  width: 200px;
}

.upload-text {
  font-size: 14px;
  color: #909399;
}

/* 设备按钮样式 */
.equipment-buttons {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
</style>
