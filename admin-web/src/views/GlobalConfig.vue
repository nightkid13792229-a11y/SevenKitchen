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

        <el-form-item label="发货自动扣减包材">
          <el-switch v-model="form.packagingDeductionEnabled" />
          <div class="form-tip form-tip-block">
            发货确认时按包裹扣真空袋/标签/泡沫箱/保温袋/冰袋；备货锅在分装完工时扣。
            <br />
            <strong>开启前请先做一次包材期初</strong>，否则第一次扣完会全是负数。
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

        <el-divider content-position="left">包材配置</el-divider>

        <el-form-item label="默认产品标签ID" prop="defaultProductLabelId">
          <el-input
            v-model="form.defaultProductLabelId"
            placeholder="输入产品标签SKU ID"
            style="width: 300px"
            clearable
          />
          <span class="form-tip">默认使用的产品标签包材</span>
        </el-form-item>

        <el-form-item label="默认冰袋ID" prop="defaultIcePackId">
          <el-input
            v-model="form.defaultIcePackId"
            placeholder="输入冰袋SKU ID"
            style="width: 300px"
            clearable
          />
          <span class="form-tip">默认使用的冰袋包材</span>
        </el-form-item>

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
import { ref, onMounted } from 'vue'
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus'
import { Picture } from '@element-plus/icons-vue'
import { globalConfigApi, type GlobalConfig, type EquipmentRecommendation } from '@/api/globalConfig'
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

const form = ref<GlobalConfig>({
  id: 'singleton',
  laborHourlyRate: 30.0,
  minOrderWeightG: 1000,
  autoDeductInventoryOnProduction: true,
  packagingDeductionEnabled: false,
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

    saving.value = true
    try {
      await globalConfigApi.update(form.value)
      ElMessage.success('配置保存成功')
      await loadConfig()
    } catch (error) {
      ElMessage.error('保存配置失败')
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
  max-width: 900px;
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
