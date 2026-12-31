<template>
  <el-form
    ref="formRef"
    :model="formData"
    :rules="formRules"
    label-width="140px"
  >
    <el-alert
      v-if="isEdit && pendingProposals.length > 0"
      type="warning"
      :closable="false"
      show-icon
      class="copy-source-alert"
    >
      <template #title>
        <span>
          当前原料有 {{ pendingProposals.length }} 条待审提案，为避免与待审改动冲突，建议先前往审核台处理。
        </span>
        <el-button
          link
          type="primary"
          style="margin-left: 8px"
          @click="goToPendingProposals"
        >
          前往审核台查看
        </el-button>
      </template>
    </el-alert>

    <el-alert
      v-if="copySourceName && !isEdit"
      type="info"
      :closable="false"
      show-icon
      class="copy-source-alert"
    >
      <template #title>
        复制自“{{ copySourceName }}”，请确认名称、规格、价格等信息后再保存。
      </template>
    </el-alert>

    <el-alert
      type="success"
      :closable="false"
      show-icon
      class="structure-alert"
    >
      <template #title>
        当前维护按原料类型分治：食材保留三层模型，补剂与包材逐步切换为单层产品模型。
      </template>
      {{ structureAlertDescription }}
    </el-alert>

    <el-alert
      v-if="
        isEdit && typeCapabilities.supportsChildSkus && !hasActiveProcurementSku
      "
      type="warning"
      :closable="false"
      show-icon
      class="missing-sku-alert"
    >
      <template #title> 当前标准原料还没有启用中的生产/采购SKU。 </template>
      后续采购建议和采购执行都会缺少可选商品，请先在下方补充至少 1
      个启用中的生产/采购SKU。
    </el-alert>

    <!-- 标准原料信息 -->
    <div class="section-title">标准原料信息</div>

    <el-form-item label="原料名称" prop="name">
      <el-autocomplete
        v-model="formData.name"
        :fetch-suggestions="querySearchIngredients"
        placeholder="输入名称或拼音首字母（如：jxr）"
        maxlength="50"
        show-word-limit
        clearable
        style="width: 100%"
        :trigger-on-focus="false"
        @select="handleIngredientSelect"
        @input="handleIngredientInput"
      />
      <!-- 相似原料提示 -->
      <div
        v-if="similarIngredients.length > 0"
        class="similar-ingredients-warning"
      >
        <el-alert type="warning" :closable="false" show-icon>
          <template #title>
            <span>已存在相似原料：</span>
            <el-tag
              v-for="item in similarIngredients"
              :key="item.id"
              type="warning"
              size="small"
              style="margin: 0 4px"
              @click="
                formData.name = item.name;
                similarIngredients = []
              "
              class="similar-tag"
            >
              {{ item.name }} ({{ Math.round(item.similarity * 100) }}%)
            </el-tag>
          </template>
        </el-alert>
      </div>
    </el-form-item>

    <el-form-item label="原料类型" prop="type">
      <el-radio-group v-model="formData.type" @change="handleTypeChange">
        <el-radio :value="IngredientType.FOOD" :disabled="isEdit"
          >食材</el-radio
        >
        <el-radio :value="IngredientType.SUPPLEMENT" :disabled="isEdit"
          >补剂</el-radio
        >
        <el-radio :value="IngredientType.PACKAGING" :disabled="isEdit"
          >包材</el-radio
        >
      </el-radio-group>
      <div v-if="isEdit" class="form-item-helper">
        已创建原料的类型不可再修改，避免子 SKU、采购与营养链路悬空。
      </div>
    </el-form-item>

    <el-form-item v-if="typeCapabilities.showTagSelector" label="标签分类">
      <div class="tag-selector-wrapper">
        <!-- 操作按钮 -->
        <div class="tag-selector-actions">
          <span class="selected-count"
            >已选 {{ selectedTagIds.length }} 个</span
          >
          <el-button size="small" @click="selectAllTags">全选</el-button>
          <el-button size="small" @click="clearAllTags">取消全选</el-button>
          <el-button type="primary" size="small" @click="showCreateTagDialog">
            <el-icon><Plus /></el-icon>
            快速新建
          </el-button>
        </div>

        <!-- 标签列表 -->
        <div v-if="allTags.length > 0" class="tag-list">
          <el-tag
            v-for="tag in allTags"
            :key="tag.id"
            class="tag-item"
            :type="selectedTagIds.includes(tag.id) ? 'primary' : 'info'"
            @click="toggleTag(tag.id)"
            style="cursor: pointer"
          >
            {{ tag.name }}
          </el-tag>
        </div>

        <!-- 空状态 -->
        <div v-else class="empty-tags-state">
          <el-empty description="暂无标签，请先创建标签">
            <el-button type="primary" @click="showCreateTagDialog"
              >创建第一个标签</el-button
            >
          </el-empty>
        </div>
      </div>
      <div class="hint-text">点击标签选择，可多选</div>

      <!-- 快速新建标签对话框 -->
      <el-dialog
        v-model="createTagDialogVisible"
        title="快速新建标签"
        width="500px"
        :close-on-click-modal="false"
      >
        <el-form :model="newTagForm" label-width="80px">
          <el-form-item label="标签名称" required>
            <el-input
              v-model="newTagForm.name"
              placeholder="请输入标签名称"
              maxlength="20"
              show-word-limit
            />
          </el-form-item>
          <el-form-item label="描述">
            <el-input
              v-model="newTagForm.description"
              type="textarea"
              :rows="2"
              placeholder="请输入标签描述（可选）"
              maxlength="100"
              show-word-limit
            />
          </el-form-item>
          <el-form-item label="颜色">
            <el-color-picker v-model="newTagForm.color" />
            <span class="hint-text">可选，为标签设置颜色标识</span>
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="createTagDialogVisible = false">取消</el-button>
          <el-button
            type="primary"
            @click="handleCreateTag"
            :loading="creatingTag"
          >
            创建并选中
          </el-button>
        </template>
      </el-dialog>
    </el-form-item>

    <!-- 标准口径 -->
    <div class="section-title">标准口径</div>

    <el-form-item label="基准单位" prop="baseUnit">
      <el-radio-group
        v-model="formData.baseUnit"
        :disabled="isEdit && Boolean(baseUnitLockReason)"
        @change="handleBaseUnitChange"
      >
        <el-radio :value="BaseUnit.G">克 (G)</el-radio>
        <el-radio :value="BaseUnit.ML">毫升 (ML)</el-radio>
        <el-radio :value="BaseUnit.PCS">个/件 (PCS)</el-radio>
      </el-radio-group>
      <div v-if="isEdit && baseUnitLockReason" class="form-item-helper">
        {{ baseUnitLockReason }}
      </div>
    </el-form-item>

    <el-form-item label="标准单位展示名">
      <el-input
        v-model="formData.baseUnitDisplayName"
        placeholder="可选，如：平勺、条"
        maxlength="20"
        style="width: 200px"
      />
      <span class="hint-text"
        >仅用于标准单位展示别名，不用于表达袋、包、盒等采购包装</span
      >
    </el-form-item>

    <el-form-item
      v-if="formData.baseUnit === BaseUnit.PCS"
      label="单个重量(克)"
      prop="weightG"
    >
      <el-input-number
        v-model="formData.weightG"
        :min="0.1"
        :max="100000"
        :step="0.1"
        :precision="1"
        controls-position="right"
        style="width: 200px"
      />
      <span class="unit-label">克</span>
      <span class="hint-text">
        <span v-if="formData.type === IngredientType.PACKAGING"
          >必填（装箱算法需要）</span
        >
        <span v-else-if="formData.type === IngredientType.SUPPLEMENT"
          >可选（用于运费计算，不填默认为0）</span
        >
        <span v-else>可选</span>
      </span>
    </el-form-item>

    <el-form-item
      v-if="
        formData.type === IngredientType.PACKAGING &&
        formData.baseUnit === BaseUnit.PCS
      "
      label="最大容量(克)"
    >
      <el-input-number
        v-model="formData.maxCapacityG"
        :min="1"
        :max="1000000"
        :step="1"
        controls-position="right"
        style="width: 200px"
      />
      <span class="unit-label">克</span>
      <span class="hint-text">包材装箱算法使用</span>
    </el-form-item>

    <div
      v-if="typeCapabilities.showProcurementStrategyEditor"
      class="section-title"
    >
      业务策略
    </div>

    <!-- 类型特定属性 -->
    <div class="section-title">{{ getTypeSpecificTitle() }}</div>

    <!-- 食材属性 -->
    <template v-if="formData.type === IngredientType.FOOD">
      <el-form-item label="CFCT分类" prop="cfct_class">
        <el-select
          v-model="foodProperties.cfct_class"
          placeholder="请选择分类"
          style="width: 200px"
        >
          <el-option
            v-for="cls in CFCT_CLASS_OPTIONS"
            :key="cls"
            :label="cls"
            :value="cls"
          />
        </el-select>
      </el-form-item>

      <el-form-item label="可食部比率" prop="edible_yield_rate">
        <el-input-number
          v-model="edibleYieldPercent"
          :min="10"
          :max="100"
          :step="1"
          :precision="1"
          controls-position="right"
          style="width: 200px"
        />
        <span class="unit-label">%</span>
        <span class="hint-text">按百分比填写，如带骨肉类为 85%；保存时仍按 0.85 的比例入库</span>
      </el-form-item>

      <el-form-item label="主要营养价值" prop="main_nutrients_desc">
        <el-input
          v-model="foodProperties.main_nutrients_desc"
          placeholder="如：高蛋白，低脂肪"
          maxlength="100"
        />
      </el-form-item>

      <el-form-item
        v-if="formData.baseUnit === BaseUnit.ML"
        label="密度(g/ml)"
        prop="density_g_per_ml"
      >
        <el-input-number
          v-model="foodProperties.density_g_per_ml"
          :min="0.1"
          :max="10"
          :step="0.01"
          :precision="3"
          controls-position="right"
          style="width: 200px"
        />
        <span class="hint-text">ML类型必填，用于体积→质量转换</span>
      </el-form-item>

      <el-form-item label="用于采购/生产">
        <el-switch v-model="formData.procurementEnabled" />
        <span class="hint-text"
          >开启后，这条食材纳入日常库存盘点与生产采购管理</span
        >
      </el-form-item>

      <!-- 当前成本（只读）：2026-11-07 成本口径归位。
           食材的成本 = 每基准单位多少钱，由采购结算写入，表单不提供编辑。 -->
      <el-form-item v-if="formData.id" label="当前成本">
        <div class="price-info-card">
          <div class="price-info-line">
            <span class="label">每 1 {{ baseUnitLabel }} 成本</span>
            <span class="value">
              {{ priceInfo ? formatBaseUnitCost(priceInfo.baseUnitCost) : '未定价' }}
            </span>
          </div>
          <div class="price-info-line">
            <span class="label">来源</span>
            <span class="value">{{ formatCostSource(priceInfo?.source) }}</span>
          </div>
          <div class="price-info-line">
            <span class="label">最近变化</span>
            <span class="value">{{ formatCostAge(priceInfo) }}</span>
          </div>
          <el-button link type="primary" @click="openIngredientCostHistory()">
            价格历史
          </el-button>
        </div>
      </el-form-item>
    </template>

    <!-- 补剂属性 -->
    <template v-if="formData.type === IngredientType.SUPPLEMENT">
      <el-form-item label="产品品牌">
        <el-input
          v-model="formData.brand"
          placeholder="如：NOW FOODS"
          maxlength="100"
          style="width: 240px"
        />
      </el-form-item>

      <el-form-item label="产品规格">
        <el-input
          v-model="formData.productModel"
          placeholder="如：100粒/瓶，134mg(200IU)/粒"
          maxlength="100"
          style="width: 320px"
        />
      </el-form-item>

      <el-form-item label="购买/采购渠道">
        <el-select
          v-model="formData.purchaseChannel"
          filterable
          clearable
          placeholder="请选择采购渠道"
          style="width: 320px"
        >
          <el-option
            v-for="option in channelSelectOptions(formData.purchaseChannel)"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </el-form-item>

      <el-form-item label="添加时机" prop="add_timing">
        <el-select
          v-model="supplementProperties.add_timing"
          placeholder="请选择添加时机"
          style="width: 200px"
        >
          <el-option
            v-for="timing in SUPPLEMENT_ADD_TIMING_OPTIONS"
            :key="timing.value"
            :label="timing.label"
            :value="timing.value"
          />
        </el-select>
        <span class="hint-text">补剂添加到食谱中的时机</span>
      </el-form-item>

      <el-form-item label="生产损耗率">
        <el-input-number
          v-model="supplementProperties.production_loss_rate"
          :min="1.0"
          :max="2.0"
          :step="0.01"
          :precision="2"
          controls-position="right"
          style="width: 200px"
        />
        <span class="hint-text">可选，覆盖全局默认值1.05</span>
      </el-form-item>

      <div class="capability-section">
        <el-form-item label="用于 DIY 推荐">
          <el-switch v-model="formData.diyEnabled" />
          <span class="hint-text"
            >开启后，这条补剂可出现在食谱补剂替代选项和 DIY 制作单中</span
          >
        </el-form-item>

        <template v-if="showSupplementPurchaseLinkField">
          <div class="capability-fields">
            <el-form-item label="购买链接">
              <div style="width: 100%">
                <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px">
                  <el-select
                    v-model="supplementPurchaseLink.platform"
                    placeholder="平台类型"
                    style="width: 180px"
                  >
                    <el-option label="淘宝/天猫" value="TAOBAO" />
                    <el-option label="京东" value="JD" />
                    <el-option label="拼多多" value="PINDUODUO" />
                    <el-option label="iHerb" value="IHERB" />
                    <el-option label="其他链接" value="OTHER" />
                    <el-option label="网页链接" value="WEBVIEW" />
                  </el-select>
                  <el-button
                    v-if="supplementPurchaseLink.platform === 'JD'"
                    size="small"
                    type="primary"
                    plain
                    :loading="convertingJdLink"
                    :disabled="!supplementPurchaseLink.url?.trim()"
                    @click="handleConvertJdPurchaseLink"
                  >
                    转为长期推广链接
                  </el-button>
                  <el-tag
                    v-if="supplementPurchaseLink.platform === 'JD' && supplementPurchaseLink.healthStatus === 'OK'"
                    size="small"
                    type="success"
                  >
                    长期有效 · 每日自动巡检
                  </el-tag>
                  <el-tag
                    v-else-if="supplementPurchaseLink.platform === 'JD' && supplementPurchaseLink.healthStatus === 'OFF_SHELF'"
                    size="small"
                    type="danger"
                  >
                    商品已下架/退出推广
                  </el-tag>
                  <el-tag
                    v-else-if="supplementPurchaseLink.platform === 'JD' && supplementPurchaseLink.healthStatus === 'LEGACY_JKL'"
                    size="small"
                    type="warning"
                  >
                    旧版京口令（30天会失效）
                  </el-tag>
                </div>
                <el-input
                  v-model="supplementPurchaseLink.url"
                  placeholder="补剂产品购买链接或口令（京东请粘贴联盟短链/长链后点「转为长期推广链接」）"
                  style="width: 100%"
                />
                <div class="form-tip">
                  <template v-if="supplementPurchaseLink.platform === 'JD'">
                    京东支持粘贴联盟短链（u.jd.com）或长链并点「转为长期推广链接」：永不过期且系统每日自动巡检是否下架，顾客复制后可在微信聊天或浏览器点击直达京东下单。
                  </template>
                  <template v-else>
                    用户点击“去购买”后会复制这里填写的商品链接或口令。
                  </template>
                </div>
              </div>
            </el-form-item>

            <el-form-item
              v-if="typeCapabilities.showSupplementImageField"
              label="产品图片"
            >
              <div class="supplement-image-panel">
                <input
                  ref="supplementImageInput"
                  type="file"
                  accept="image/*"
                  class="supplement-image-input"
                  @change="handleSupplementImageFileChange"
                />
                <div
                  v-if="supplementProperties.image_url"
                  class="supplement-image-preview-card"
                >
                  <el-image
                    :src="supplementProperties.image_url"
                    :preview-src-list="[supplementProperties.image_url]"
                    fit="cover"
                    preview-teleported
                    class="supplement-image-preview"
                  />
                  <div class="supplement-image-actions">
                    <el-button
                      :loading="supplementImageUploading"
                      @click="triggerSupplementImagePicker"
                    >
                      替换图片
                    </el-button>
                    <el-button
                      type="danger"
                      plain
                      :loading="supplementImageUploading"
                      @click="handleRemoveSupplementImage"
                    >
                      删除图片
                    </el-button>
                  </div>
                </div>
                <div v-else class="supplement-image-empty">
                  <div class="supplement-image-empty-copy">
                    推荐上传 1:1 方图，系统会自动裁切并用于小程序 DIY
                    制作单推荐弹窗展示。
                  </div>
                  <el-button
                    type="primary"
                    :loading="supplementImageUploading"
                    @click="triggerSupplementImagePicker"
                  >
                    上传图片
                  </el-button>
                </div>
                <div class="hint-text">
                  建议原图清晰、主体居中，推荐尺寸 1200 × 1200。
                  <span v-if="!props.ingredient?.id"
                    >选好图片后，保存原料即可生效。</span
                  >
                </div>
              </div>
            </el-form-item>
          </div>
        </template>
      </div>

      <div class="capability-section">
        <el-form-item label="用于采购/生产">
          <el-switch v-model="formData.procurementEnabled" />
          <span class="hint-text"
            >开启后，这条补剂可用于采购、生产和库存执行</span
          >
        </el-form-item>

        <template v-if="showSupplementPurchaseFields">
          <div class="capability-fields">
            <el-form-item label="采购单位">
              <el-input
                v-model="formData.purchaseUnit"
                placeholder="如：瓶、盒、袋"
                maxlength="50"
                style="width: 180px"
              />
            </el-form-item>

            <el-form-item label="换算倍数">
              <el-input-number
                v-model="formData.purchaseToBaseRatio"
                :min="0.01"
                :precision="2"
                :step="0.01"
                controls-position="right"
                style="width: 180px"
              />
              <span class="hint-text"
                >1 个采购单位等于多少
                {{ BaseUnitLabels[formData.baseUnit] }}</span
              >
            </el-form-item>

            <el-form-item label="当前采购价">
              <el-input-number
                v-model="formData.currentPricePerPurchaseUnit"
                :min="0"
                :precision="priceInputPrecision"
                :step="priceInputStep"
                controls-position="right"
                style="width: 180px"
              />
              <span class="hint-text"
                >单层补剂直接使用这条标准原料上的采购价格</span
              >
            </el-form-item>
          </div>
        </template>
      </div>

      <div class="capability-section">
        <el-form-item label="补剂商城上架">
          <el-switch v-model="formData.supplementRetailEnabled" />
          <span class="hint-text"
            >开启商城售卖需填写物理形态、原厂保质期、储存条件及安全库存；液体形态不支持商城分装上架</span
          >
        </el-form-item>

        <div class="capability-fields">
          <el-form-item label="物理形态">
            <el-select
              v-model="formData.physicalForm"
              clearable
              placeholder="请选择物理形态"
              style="width: 200px"
            >
              <el-option
                v-for="(label, code) in PHYSICAL_FORM_LABELS"
                :key="code"
                :label="label"
                :value="code"
              />
            </el-select>
          </el-form-item>

          <el-form-item label="内容物油性">
            <el-switch v-model="formData.isOilBased" />
            <span class="hint-text">软胶囊油剂或液体油脂类建议开启</span>
          </el-form-item>

          <el-form-item label="原厂保质期(月)">
            <el-input-number
              v-model="formData.shelfLifeMonths"
              :min="1"
              :max="120"
              :step="1"
              controls-position="right"
              placeholder="如：24"
              style="width: 180px"
            />
          </el-form-item>

          <el-form-item label="开封后效期(天)">
            <el-input-number
              v-model="formData.openedShelfLifeDays"
              :min="1"
              :max="3650"
              :step="1"
              controls-position="right"
              placeholder="可选，如：90"
              style="width: 180px"
            />
          </el-form-item>

          <el-form-item label="储存条件">
            <el-input
              v-model="formData.storageCondition"
              maxlength="200"
              placeholder="例如：避光、密封、阴凉干燥处保存"
              style="width: 420px"
            />
          </el-form-item>
        </div>
      </div>
    </template>

    <!-- 包材属性 -->
    <template v-if="formData.type === IngredientType.PACKAGING">
      <el-form-item label="用于采购/生产">
        <el-switch v-model="formData.procurementEnabled" />
        <span class="hint-text"
          >开启后，这条包材可用于采购、库存和生产执行</span
        >
      </el-form-item>

      <el-form-item label="产品品牌">
        <el-input
          v-model="formData.brand"
          placeholder="如：盒马、某包材品牌"
          maxlength="100"
          style="width: 240px"
        />
      </el-form-item>

      <el-form-item label="产品规格">
        <el-input
          v-model="formData.productModel"
          placeholder="如：4号泡沫箱 / 30个装"
          maxlength="100"
          style="width: 320px"
        />
      </el-form-item>

      <el-form-item label="采购渠道">
        <el-select
          v-model="formData.purchaseChannel"
          filterable
          clearable
          placeholder="请选择采购渠道"
          style="width: 320px"
        >
          <el-option
            v-for="option in channelSelectOptions(formData.purchaseChannel)"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </el-form-item>

      <el-form-item label="采购单位">
        <el-input
          v-model="formData.purchaseUnit"
          placeholder="如：箱、卷、袋"
          maxlength="50"
          style="width: 180px"
        />
      </el-form-item>

      <el-form-item label="换算倍数">
        <el-input-number
          v-model="formData.purchaseToBaseRatio"
          :min="0.01"
          :precision="2"
          :step="0.01"
          controls-position="right"
          style="width: 180px"
        />
        <span class="hint-text"
          >1 个采购单位等于多少 {{ BaseUnitLabels[formData.baseUnit] }}</span
        >
      </el-form-item>

      <el-form-item label="当前采购价">
        <el-input-number
          v-model="formData.currentPricePerPurchaseUnit"
          :min="0"
          :precision="priceInputPrecision"
          :step="priceInputStep"
          controls-position="right"
          style="width: 180px"
        />
        <span class="hint-text" style="margin-left: 8px">
          {{ formatUnitPricePreview }}
        </span>
      </el-form-item>

      <!-- 算价信息（2026-11-06 单一来源改造）：只读，回答"多少钱一单位、哪来的、多久没变" -->
      <el-form-item v-if="formData.id && priceInfo" label="算价信息">
        <div class="price-info-card">
          <div class="price-info-line">
            <span class="label">每 {{ baseUnitLabel }} 单价</span>
            <span class="value">{{ formatAdaptiveUnitCost(priceInfo.baseUnitCost) }}</span>
          </div>
          <div class="price-info-line">
            <span class="label">价格来源</span>
            <span class="value">
              {{ formatCostSource(priceInfo.source) }}
            </span>
          </div>
          <div class="price-info-line">
            <span class="label">最近采购</span>
            <span class="value">{{ priceInfo.purchasedAt ? priceInfo.purchasedAt.slice(0, 10) : '从未采购' }}</span>
          </div>
          <div class="price-info-line">
            <span class="label">距今</span>
            <span class="value" :class="{ 'is-stale': isPriceStale }">
              {{ priceInfo.ageDays === null || priceInfo.ageDays === undefined ? '—' : priceInfo.ageDays + ' 天' }}
              <span v-if="isPriceStale" class="stale-hint">（超过 90 天，建议核对）</span>
            </span>
          </div>
        </div>
      </el-form-item>

      <el-form-item label="消耗品类型" prop="is_consumable">
        <el-radio-group v-model="packagingProperties.is_consumable">
          <el-radio :value="true">消耗品</el-radio>
          <el-radio :value="false">固定资产</el-radio>
        </el-radio-group>
        <div class="hint-text">
          消耗品：每单消耗，计入成本（如真空袋、标签）<br />
          固定资产：重复使用，不计入单笔成本（如保温箱、密封盒）
        </div>
      </el-form-item>
    </template>

    <!-- 库存与安全库存设置（食材 / 补剂 / 包材统一收口到标准原料） -->
    <template v-if="showStockPolicySection">
      <div class="section-title">库存设置</div>

      <el-form-item label="是否需要入库">
        <el-switch
          v-model="formData.inventoryTracked"
          active-text="需要入库"
          inactive-text="无需入库"
        />
        <span class="hint-text">
          开启后纳入库存入库、盘点与备货提醒；关闭表示当日采买用不完即弃、无需入库（保存后如有残留库存会自动清零）
        </span>
      </el-form-item>

      <el-form-item
        v-if="formData.inventoryTracked !== false"
        label="安全库存"
        prop="safetyStock"
        required
      >
        <el-input-number
          v-model="formData.safetyStock"
          :min="0"
          :precision="2"
          :step="1"
          controls-position="right"
          placeholder="请输入安全库存（可填 0）"
          style="width: 200px"
        />
        <span class="unit-label">{{ stockUnitDisplayLabel }}</span>
        <span class="hint-text">
          必填（允许填 0）；按基准单位填写，现存 + 在途低于此值时在小程序库存首页触发备货提醒
        </span>
      </el-form-item>

      <el-form-item v-else label="安全库存">
        <span class="hint-text">
          已设为无需入库，免填安全库存，且不出现在小程序库存管理首页与备货提醒中。
        </span>
      </el-form-item>
    </template>

    <!-- 标签信息（合规）：决定这个原料在标签上出现在哪一段、写成什么 -->
    <template v-if="formData.type !== IngredientType.PACKAGING">
      <div class="section-title">标签信息</div>

      <el-form-item label="标签类型" prop="label_category">
        <el-radio-group v-model="formData.properties.label_category">
          <el-radio value="FEED_MATERIAL">饲料原料</el-radio>
          <el-radio value="FEED_ADDITIVE">饲料添加剂</el-radio>
        </el-radio-group>
        <div class="hint-text">
          饲料原料写进「原料组成」，按加入量降序；饲料添加剂写进「添加剂组成」，只列名称。判断依据：先查《饲料原料目录》，查不到再查《饲料添加剂品种目录》。
        </div>
      </el-form-item>

      <el-form-item label="标签名称" prop="label_names">
        <el-select
          v-model="formData.properties.label_names"
          multiple
          filterable
          allow-create
          default-first-option
          :reserve-keyword="false"
          placeholder="输入合规名称后回车，可填多个"
          style="width: 420px"
        />
        <div class="hint-text">
          用目录里的规范写法，不要带「片 / 胶囊 / 粉」这类剂型。复合补剂请按营养素逐个填写。
        </div>
      </el-form-item>

      <el-form-item label="名称依据">
        <el-input
          v-model="formData.properties.label_name_source"
          placeholder="如：饲料添加剂品种目录（2023 版）"
          maxlength="120"
          style="width: 420px"
        />
      </el-form-item>

      <template v-if="isEdit">
        <div class="section-title">过敏原标签</div>
        <el-form-item label="关联过敏原">
          <div style="width: 100%">
            <el-select
              v-model="selectedAllergenTagIds"
              multiple
              filterable
              clearable
              placeholder="选择该原料包含的过敏原标签"
              style="width: 420px"
              @change="allergensDirty = true"
            >
              <el-option
                v-for="tag in allAllergens"
                :key="tag.id"
                :label="tag.name"
                :value="tag.id"
              />
            </el-select>
            <div v-if="unselectedSuggestedAllergens.length" class="hint-text" style="margin-top: 6px">
              <span>疑似匹配过敏原（点击快速添加）：</span>
              <el-tag
                v-for="s in unselectedSuggestedAllergens"
                :key="s.id"
                type="warning"
                size="small"
                effect="plain"
                style="margin: 0 4px; cursor: pointer"
                @click="addSuggestedAllergen(s.id)"
              >
                + {{ s.name }}
              </el-tag>
            </div>
          </div>
        </el-form-item>
      </template>
    </template>

    <!-- FOOD only child SKU management -->
    <template v-if="typeCapabilities.supportsChildSkus && isEdit">
      <div class="section-title section-title-with-tag">
        <span>DIY制作单推荐商品</span>
        <el-tag size="small" type="primary"
          >已配置 {{ recommendedProductCount }} 个</el-tag
        >
      </div>
      <div class="recommended-products-section">
        <div class="rp-header">
          <el-button
            type="primary"
            size="small"
            :icon="Plus"
            @click="openRpDialog()"
            >新增DIY制作单推荐商品</el-button
          >
          <span class="hint-text" style="margin-left: 8px"
            >面向用户家庭制作场景，维护可复制的商品链接或口令</span
          >
        </div>
        <div v-if="recommendedProducts.length === 0" class="rp-empty">
          暂无DIY制作单推荐商品，点击上方按钮添加
        </div>
        <div v-else class="rp-list">
          <div v-for="rp in recommendedProducts" :key="rp.id" class="rp-card">
            <div class="rp-card-main">
              <div class="rp-card-info">
                <span class="rp-name">{{ rp.name }}</span>
                <el-tag v-if="rp.brand" size="small" type="info">{{
                  rp.brand
                }}</el-tag>
                <el-tag v-if="rp.productModel" size="small" type="info">{{
                  rp.productModel
                }}</el-tag>
                <el-tag v-if="rp.purchaseChannel" size="small" type="warning">{{
                  rp.purchaseChannel
                }}</el-tag>
                <el-tag size="small" effect="plain"
                  >建议顺序 {{ rp.sortOrder }}</el-tag
                >
                <el-tag :type="rp.isActive ? 'success' : 'info'" size="small">
                  {{ rp.isActive ? '已启用' : '已停用' }}
                </el-tag>
              </div>
              <div class="rp-card-actions">
                <el-button
                  size="small"
                  link
                  type="primary"
                  @click="openRpDialog(rp)"
                  >编辑</el-button
                >
                <el-button
                  size="small"
                  link
                  type="warning"
                  @click="toggleRpActive(rp)"
                >
                  {{ rp.isActive ? '停用' : '启用' }}
                </el-button>
                <el-popconfirm
                  title="确认删除此DIY制作单推荐商品？"
                  @confirm="deleteRp(rp.id)"
                >
                  <template #reference>
                    <el-button size="small" link type="danger">删除</el-button>
                  </template>
                </el-popconfirm>
              </div>
            </div>
            <div
              v-if="
                rp.purchaseChannel ||
                rp.purchaseLink?.url ||
                rp.imageUrl
              "
              class="rp-card-detail"
            >
              <span v-if="rp.purchaseChannel"
                >渠道：{{ rp.purchaseChannel }}</span
              >
              <span v-if="rp.purchaseLink?.url">已配置推荐链接</span>
              <span v-if="rp.imageUrl">已配置商品图片</span>
            </div>
          </div>
        </div>
      </div>

      <el-divider content-position="left">生产/采购SKU</el-divider>
      <div class="recommended-products-section">
        <div class="rp-header">
          <el-button
            type="primary"
            size="small"
            :icon="Plus"
            @click="openProcurementDialog()"
            >新增生产/采购SKU</el-button
          >
          <span class="hint-text" style="margin-left: 8px"
            >面向采购和生产场景，维护渠道、规格、换算、价格和库存策略</span
          >
        </div>
        <div v-if="procurementSkus.length === 0" class="rp-empty">
          暂无生产/采购SKU，点击上方按钮添加
        </div>
        <div v-else class="rp-list">
          <div v-for="sku in procurementSkus" :key="sku.id" class="rp-card">
            <div class="rp-card-main">
              <div class="rp-card-info">
                <span class="rp-name">{{ sku.name }}</span>
                <el-tag v-if="sku.brand" size="small" type="info">{{
                  sku.brand
                }}</el-tag>
                <el-tag v-if="sku.productModel" size="small" type="info">{{
                  sku.productModel
                }}</el-tag>
                <el-tag :type="sku.isActive ? 'success' : 'info'" size="small">
                  {{ sku.isActive ? '已启用' : '已停用' }}
                </el-tag>
                <el-tag
                  v-if="sku.createdSource === 'STAFF_APP'"
                  size="small"
                  type="warning"
                >
                  员工新增</el-tag
                >
              </div>
              <div
                v-if="sku.createdSource === 'STAFF_APP'"
                class="rp-card-origin"
              >
                员工 {{ sku.createdByName || '（未知）' }} · {{
                  formatStaffAddedDate(sku.createdAt)
                }} 添加
              </div>
              <div class="rp-card-actions">
                <el-button
                  size="small"
                  link
                  type="primary"
                  @click="openProcurementPriceHistory(sku)"
                  >价格历史</el-button
                >
                <el-button
                  size="small"
                  link
                  type="primary"
                  @click="openProcurementDialog(sku)"
                  >编辑</el-button
                >
                <el-button
                  size="small"
                  link
                  type="warning"
                  @click="toggleProcurementSkuActive(sku)"
                >
                  {{ sku.isActive ? '停用' : '启用' }}
                </el-button>
                <el-popconfirm
                  title="确认删除此生产/采购SKU？"
                  @confirm="deleteProcurementSku(sku.id)"
                >
                  <template #reference>
                    <el-button size="small" link type="danger">删除</el-button>
                  </template>
                </el-popconfirm>
              </div>
            </div>
            <div
              v-if="
                sku.purchaseChannel ||
                sku.purchaseUnit ||
                sku.currentPurchasePrice !== null ||
                getProcurementSkuConvertedPriceText(
                  sku,
                  formData.baseUnit,
                  formData.baseUnitDisplayName,
                ) ||
                sku.notes
              "
              class="rp-card-detail"
            >
              <span v-if="sku.purchaseChannel"
                >渠道：{{ sku.purchaseChannel }}</span
              >
              <span v-if="sku.purchaseUnit"
                >采购单位：{{ sku.purchaseUnit }}</span
              >
              <span v-if="sku.currentPurchasePrice !== null">
                当前采购价：¥{{ Number(sku.currentPurchasePrice).toFixed(2) }}
                <template v-if="sku.purchaseUnit"
                  >/ {{ sku.purchaseUnit }}</template
                >
              </span>
              <span
                v-if="
                  getProcurementSkuConvertedPriceText(
                    sku,
                    formData.baseUnit,
                    formData.baseUnitDisplayName,
                  )
                "
              >
                {{
                  getProcurementSkuConvertedPriceText(
                    sku,
                    formData.baseUnit,
                    formData.baseUnitDisplayName,
                  )
                }}
              </span>
              <span v-if="sku.purchaseToBaseRatio !== null"
                >换算：1 {{ sku.purchaseUnit || '单位' }} =
                {{ sku.purchaseToBaseRatio }}
                {{ BaseUnitLabels[formData.baseUnit] }}</span
              >
            </div>
          </div>
        </div>
      </div>
    </template>
    <template v-else-if="typeCapabilities.supportsChildSkus && !isEdit">
      <div class="section-title">SKU 管理</div>
      <div class="sku-guide-card">
        <div class="sku-guide-title">
          先保存标准原料，再继续补充推荐商品和生产/采购SKU
        </div>
        <div class="sku-guide-desc">
          保存成功后，当前弹窗会保持打开，你可以继续补充DIY制作单
          推荐商品，以及面向采购/生产场景的生产/采购SKU。
        </div>
      </div>
    </template>

    <!-- Actions -->
    <el-form-item>
      <el-button type="primary" @click="handleSubmit" :loading="submitting">
        保存
      </el-button>
      <el-button @click="handleCancel">取消</el-button>
    </el-form-item>
  </el-form>

  <!-- 生产/采购SKU 编辑弹窗 -->
  <el-dialog
    v-model="rpDialogVisible"
    :title="rpEditingId ? '编辑DIY制作单推荐商品' : '新增DIY制作单推荐商品'"
    width="640px"
    destroy-on-close
    @closed="handleRpDialogClosed"
  >
    <el-form :model="rpForm" label-width="120px">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        class="sku-dialog-alert"
      >
        这里记录的是面向DIY制作单
        的推荐商品，可配置购买链接或口令和商品图片，方便小程序端展示并复制给用户。
      </el-alert>
      <el-form-item label="SKU 名称" required>
        <el-input
          v-model="rpForm.name"
          placeholder="如：沃尔玛糙米 600g/罐"
          maxlength="100"
        />
      </el-form-item>
      <el-form-item label="品牌">
        <el-autocomplete
          v-model="rpForm.brand"
          :fetch-suggestions="querySearchSkuBrands"
          placeholder="产品品牌"
          maxlength="100"
          style="width: 200px"
        />
      </el-form-item>
      <el-form-item label="零售规格">
        <el-input
          v-model="rpForm.productModel"
          placeholder="如：200g装、60粒/瓶、1kg/袋"
          maxlength="100"
          style="width: 240px"
        />
      </el-form-item>
      <el-form-item label="采购渠道">
        <el-select
          v-model="rpForm.purchaseChannel"
          filterable
          clearable
          placeholder="请选择采购渠道"
          style="width: 300px"
        >
          <el-option
            v-for="option in channelSelectOptions(rpForm.purchaseChannel)"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </el-form-item>
      <el-form-item label="购买链接">
        <div style="width: 100%">
          <el-select
            v-model="rpForm.purchaseLinkPlatform"
            placeholder="平台类型"
            style="width: 160px; margin-bottom: 8px"
          >
            <el-option label="淘宝/天猫" value="TAOBAO" />
            <el-option label="京东" value="JD" />
            <el-option label="拼多多" value="PINDUODUO" />
            <el-option label="iHerb" value="IHERB" />
            <el-option label="其他链接" value="OTHER" />
            <el-option label="网页链接" value="WEBVIEW" />
          </el-select>
          <el-input
            v-model="rpForm.purchaseLinkUrl"
            placeholder="商品购买链接或口令"
            style="width: 100%"
          />
          <div class="form-tip">
            用户点击“去购买”后会复制这里填写的商品链接或口令。
          </div>
        </div>
      </el-form-item>
      <el-form-item label="商品图片">
        <div class="rp-image-panel">
          <div v-if="rpForm.imageUrl" class="rp-image-preview-card">
            <el-image
              :src="rpForm.imageUrl"
              :preview-src-list="[rpForm.imageUrl]"
              fit="cover"
              preview-teleported
              class="rp-image-preview"
            />
            <div class="rp-image-actions">
              <el-upload
                :show-file-list="false"
                accept="image/*"
                :before-upload="handleRpImageUpload"
                :disabled="rpImageUploading"
              >
                <el-button :loading="rpImageUploading">替换图片</el-button>
              </el-upload>
              <el-button
                type="danger"
                plain
                :loading="rpImageUploading"
                @click="handleRemoveRpImage"
              >
                删除图片
              </el-button>
            </div>
          </div>
          <div v-else class="rp-image-empty">
            <div class="rp-image-empty-copy">
              推荐上传 1:1 方图，系统会自动裁切并用于小程序 DIY
              制作单推荐商品展示。
            </div>
            <el-upload
              :show-file-list="false"
              accept="image/*"
              :before-upload="handleRpImageUpload"
              :disabled="rpImageUploading"
            >
              <el-button type="primary" :loading="rpImageUploading"
                >上传图片</el-button
              >
            </el-upload>
          </div>
          <div class="hint-text">
            建议原图清晰、主体居中，推荐尺寸 1200 × 1200。
            新增商品未保存前上传的图片会在取消弹窗时自动清理。
          </div>
        </div>
      </el-form-item>
      <el-form-item label="建议顺序">
        <el-input-number
          v-model="rpForm.sortOrder"
          :min="0"
          style="width: 140px"
        />
        <span class="hint-text"
          >数字越小越靠前，生成采购清单时越容易成为默认建议 SKU</span
        >
      </el-form-item>
      <el-form-item label="启用此 SKU">
        <el-switch v-model="rpForm.isActive" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="rpDialogVisible = false">取消</el-button>
      <el-button type="primary" :loading="rpSaving" @click="saveRp"
        >保存</el-button
      >
    </template>
  </el-dialog>

  <!-- 生产/采购SKU 编辑弹窗 -->
  <el-dialog
    v-model="procurementDialogVisible"
    :title="procurementEditingId ? '编辑生产/采购SKU' : '新增生产/采购SKU'"
    width="640px"
    destroy-on-close
  >
    <el-form :model="procurementForm" label-width="120px">
      <el-form-item label="SKU名称" required>
        <el-input
          v-model="procurementForm.name"
          placeholder="采购时使用的商品名称"
          maxlength="100"
        />
      </el-form-item>
      <el-form-item label="品牌">
        <el-autocomplete
          v-model="procurementForm.brand"
          :fetch-suggestions="querySearchSkuBrands"
          placeholder="商品品牌"
          maxlength="100"
          style="width: 220px"
        />
      </el-form-item>
      <el-form-item label="产品规格">
        <el-input
          v-model="procurementForm.productModel"
          placeholder="如：500g/袋、60粒/瓶"
          maxlength="100"
          style="width: 220px"
        />
      </el-form-item>
      <el-form-item label="采购渠道">
        <el-select
          v-model="procurementForm.purchaseChannel"
          filterable
          clearable
          placeholder="请选择采购渠道"
          style="width: 320px"
        >
          <el-option
            v-for="option in skuPurchaseChannelOptions"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </el-form-item>
      <el-form-item label="采购单位">
        <el-select
          v-model="procurementForm.purchaseUnit"
          filterable
          clearable
          placeholder="请选择采购单位"
          style="width: 160px"
        >
          <el-option
            v-for="unit in procurementPurchaseUnitOptions"
            :key="unit"
            :label="unit"
            :value="unit"
          />
        </el-select>
      </el-form-item>
      <el-form-item label="换算倍数">
        <el-input-number
          v-model="procurementForm.purchaseToBaseRatio"
          :min="0.01"
          :precision="2"
          :step="0.01"
          :disabled="hasLayeredPackaging"
          style="width: 180px"
        />
        <span class="hint-text" style="margin-left: 8px">
          <template v-if="hasLayeredPackaging">
            这个商品是多层包装（{{ layeredPackagingText }}），倍数由层级决定；
            要改层级请到「员工新增的采购商品」页
          </template>
          <template v-else>
            1 个采购单位等于多少 {{ BaseUnitLabels[formData.baseUnit] }}
          </template>
        </span>
      </el-form-item>
      <el-form-item label="当前采购价">
        <el-input-number
          v-model="procurementForm.currentPurchasePrice"
          :min="0"
          :precision="priceInputPrecision"
          :step="priceInputStep"
          style="width: 180px"
        />
        <span class="hint-text" style="margin-left: 8px"
          >原料还<b>没有成本</b>时，这一格会折算成「每{{ baseUnitLabel }}多少钱」
          写进原料档案，直接决定食谱成本（2026-11-07）。已有成本时不覆盖。</span
        >
      </el-form-item>
      <el-form-item v-if="!procurementEditingId" label="期初库存">
        <el-input-number
          v-model="procurementForm.openingStock"
          :min="0"
          :precision="2"
          :step="0.1"
          style="width: 180px"
        />
        <span class="hint-text" style="margin-left: 8px"
          >按采购单位填写；没有就填 0 或留空。之后入库、领用会继续累加</span
        >
      </el-form-item>
      <el-form-item label="启用状态">
        <el-switch v-model="procurementForm.isActive" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="procurementDialogVisible = false">取消</el-button>
      <el-button
        type="primary"
        :loading="procurementSaving"
        @click="saveProcurementSku"
        >保存</el-button
      >
    </template>
  </el-dialog>

  <!-- 食材成本历史（2026-11-07）：只读 -->
  <el-dialog
    v-model="ingredientCostHistoryVisible"
    title="成本历史"
    width="760px"
    destroy-on-close
  >
    <el-table
      v-loading="ingredientCostHistoryLoading"
      :data="ingredientCostHistoryRows"
      size="small"
      style="width: 100%"
      empty-text="还没有成本记录"
    >
      <el-table-column label="时间" width="160">
        <template #default="{ row }">{{ formatDateTime(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="变化" min-width="180">
        <template #default="{ row }">
          <span v-if="row.oldCostPerBaseUnit === null">首次定价</span>
          <span v-else>
            {{ formatBaseUnitCost(row.oldCostPerBaseUnit) }} →
            {{ formatBaseUnitCost(row.newCostPerBaseUnit) }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="来源" width="180">
        <template #default="{ row }">{{ formatCostSource(row.source) }}</template>
      </el-table-column>
      <el-table-column label="操作人" width="120">
        <template #default="{ row }">{{ row.operatorName || '—' }}</template>
      </el-table-column>
    </el-table>
  </el-dialog>

  <el-dialog
    v-model="priceHistoryDialogVisible"
    :title="priceHistorySku ? `${priceHistorySku.name}：价格历史` : '价格历史'"
    width="820px"
    destroy-on-close
  >
    <el-table
      v-loading="priceHistoryLoading"
      :data="priceHistoryRows"
      size="small"
      style="width: 100%"
      empty-text="暂无生效采购价历史"
    >
      <el-table-column label="生效时间" width="150">
        <template #default="{ row }">
          {{ formatDateTime(row.createdAt) }}
        </template>
      </el-table-column>
      <el-table-column label="来源" width="110">
        <template #default="{ row }">
          <el-tag size="small" :type="getPriceHistorySourceTag(row.source)">
            {{ getPriceHistorySourceText(row.source) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="原采购价" width="110" align="right">
        <template #default="{ row }">
          {{ formatCurrency(row.oldPrice) }}
        </template>
      </el-table-column>
      <el-table-column label="新采购价" width="110" align="right">
        <template #default="{ row }">
          {{ formatCurrency(row.newPrice) }}
        </template>
      </el-table-column>
      <el-table-column label="关联单据" min-width="190">
        <template #default="{ row }">
          <div class="price-history-docs">
            <span v-if="row.reimbursementId"
              >报销：{{ shortId(row.reimbursementId) }}</span
            >
            <span v-if="row.purchaseRecordId"
              >采购：{{ shortId(row.purchaseRecordId) }}</span
            >
            <span v-if="!row.reimbursementId && !row.purchaseRecordId">-</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="备注" min-width="180" show-overflow-tooltip>
        <template #default="{ row }">
          {{ row.note || '-' }}
        </template>
      </el-table-column>
      <el-table-column label="操作" width="120" fixed="right">
        <template #default="{ row }">
          <el-button
            size="small"
            link
            type="primary"
            @click="rollbackProcurementSkuPrice(row)"
          >
            回退到此价
          </el-button>
        </template>
      </el-table-column>
    </el-table>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, reactive, watch, computed, onMounted, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import type { FormInstance, FormRules, UploadProps } from 'element-plus'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Delete } from '@element-plus/icons-vue'
import {
  ingredientTagApi,
  type IngredientTag,
  type CreateTagDto,
} from '@/api/ingredientTags'
import { affiliateApi, ingredientApi } from '@/api/ingredients'
import {
  ingredientWorkbenchApi,
  type AllergenTagOption,
} from '@/api/ingredientWorkbench'
import { PHYSICAL_FORM_LABELS } from '@/api/supplementShop'
import { platformOptionsApi } from '@/api/platformOptions'
import { formatPackagingText, legacyPackaging } from '@/utils/packagingDisplay'
import {
  fetchPublicOptionSet,
  type PublicOptionItem,
} from '@/api/platformOptions'
import { buildSupplementActiveNutrientsFromNutritionProfile } from '@/utils/ingredientNutrition'
import { formatAdaptiveUnitCost, formatBaseUnitCost } from '@/utils/costFormat'
import {
  isEdibleYieldPercentInRange,
  toEdibleYieldPercent,
  toEdibleYieldRate,
} from '@/utils/edibleYield'
import {
  getDefaultProcurementStrategyForType,
  getIngredientTypeCapabilities,
  shouldLoadChildSkuData,
  isIngredientInventoryActive,
  requiresIngredientSafetyStock,
  shouldShowSupplementPurchaseFields as resolveSupplementPurchaseFieldsVisibility,
  shouldShowSupplementPurchaseLinkField as resolveSupplementPurchaseLinkVisibility,
} from '@/utils/ingredientTypeCapabilities'
import { normalizeProcurementSkuOptionalText } from './procurementSkuForm'
import { getProcurementSkuConvertedPriceText } from './procurementSkuDisplay'
import {
  IngredientType,
  IngredientProcurementStrategy,
  BaseUnit,
  SupplementAddTiming,
  BaseUnitLabels,
  IngredientProcurementStrategyLabels,
  CFCT_CLASS_OPTIONS,
  type PurchaseLinkConfig,
  type Ingredient,
  type IngredientForm,
  type FoodProperties,
  type ProcurementSku,
  type ProcurementSkuForm,
  type ProcurementSkuPriceHistory,
  type ProcurementSkuPriceHistorySource,
  type SupplementProperties,
  type PackagingProperties,
  type RecommendedProduct,
  type RecommendedProductForm,
  type IngredientPriceBasis,
} from '@/types/ingredient'

interface Props {
  ingredient?: IngredientForm | Ingredient
  copySourceName?: string
}

interface Emits {
  (e: 'submit', data: IngredientForm): void
  (e: 'cancel'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()
const router = useRouter()

const formRef = ref<FormInstance>()
const submitting = ref(false)
const allTags = ref<IngredientTag[]>([])
const allIngredients = ref<Ingredient[]>([])
const selectedTagIds = ref<string[]>([])
const allAllergens = ref<AllergenTagOption[]>([])
const selectedAllergenTagIds = ref<string[]>([])
const suggestedAllergens = ref<AllergenTagOption[]>([])
const allergensDirty = ref(false)
const pendingProposals = ref<Array<{ id: string; title: string; status: string }>>([])
const baseUnitLockReason = ref('')
let workbenchContextToken = 0

const unselectedSuggestedAllergens = computed(() => {
  const chosen = new Set(selectedAllergenTagIds.value)
  return suggestedAllergens.value.filter((item) => !chosen.has(item.id))
})

function addSuggestedAllergen(tagId: string) {
  if (!selectedAllergenTagIds.value.includes(tagId)) {
    selectedAllergenTagIds.value = [...selectedAllergenTagIds.value, tagId]
    allergensDirty.value = true
  }
}

function goToPendingProposals() {
  if (!formData.id) return
  void router.push({
    name: 'IngredientProposals',
    query: { targetIngredientId: formData.id, status: 'PENDING_REVIEW' },
  })
}

async function loadWorkbenchContext() {
  const reqToken = ++workbenchContextToken
  pendingProposals.value = []
  suggestedAllergens.value = []
  baseUnitLockReason.value = ''
  if (!allergensDirty.value) {
    selectedAllergenTagIds.value = []
  }
  if (!formData.id) return

  const targetId = formData.id
  try {
    const [tags, profile] = await Promise.all([
      ingredientWorkbenchApi.listAllergens({ silent: true }).catch(() => []),
      ingredientWorkbenchApi.getFullProfile(targetId, { silent: true }).catch(() => null),
    ])
    if (reqToken !== workbenchContextToken || formData.id !== targetId) return
    allAllergens.value = tags
    if (profile) {
      pendingProposals.value = (profile.pendingProposals || []).filter(
        (item) => item.status === 'PENDING_REVIEW',
      )
      if (!allergensDirty.value) {
        selectedAllergenTagIds.value = (profile.allergens || []).map((a) => a.allergenTagId)
      }
      suggestedAllergens.value = profile.suggestedAllergens || []

      const lockReasons: string[] = []
      if ((profile.associations?.procurementSkus?.length ?? 0) > 0) lockReasons.push('采购商品')
      if ((profile.inventorySummary?.ledgerEntryCount ?? 0) > 0) lockReasons.push('库存流水')
      if ((profile.recipeUsages?.publishedTotalCount ?? 0) > 0) lockReasons.push('已发布食谱')
      baseUnitLockReason.value = lockReasons.length
        ? `该原料已存在${lockReasons.join('、')}，为避免换算口径错误，基准单位已锁定`
        : ''
    }
  } catch {
    // 辅助提醒加载失败不影响编辑主流程
  }
}
const similarIngredients = ref<
  Array<{ id: string; name: string; similarity: number }>
>([])
const similarUnits = ref<string[]>([])

// 常用采购单位数据库
const COMMON_PURCHASE_UNITS = [
  'kg',
  'g',
  '斤',
  '两',
  '吨', // 重量单位
  '箱',
  '盒',
  '瓶',
  '袋',
  '包',
  '桶', // 容器单位
  '个',
  '片',
  '粒',
  '条',
  '块',
  '张', // 计数单位
  '米',
  '卷',
  '捆',
  '把',
  '扎', // 长度/束状单位
  '升',
  '毫升',
  'ml',
  'L',
  'ml', // 容积单位
]

// 单位别名映射表（别名 -> 标准单位）
const UNIT_ALIASES: Record<string, string> = {
  // kg 别名
  KG: 'kg',
  Kg: 'kg',
  公斤: 'kg',
  千克: 'kg',
  kilo: 'kg',

  // g 别名
  G: 'g',
  克: 'g',
  gram: 'g',
  公克: 'g',

  // 斤两
  市斤: '斤',
  市两: '两',

  // 箱盒
  箱子: '箱',
  盒子: '盒',
  纸箱: '箱',
}

// 拼音映射表（常用汉字）
const PINYIN_MAP: Record<string, string> = {
  鸡: 'j',
  胸: 'x',
  肉: 'r',
  腿: 't',
  肝: 'g',
  心: 'x',
  猪: 'z',
  牛: 'n',
  羊: 'y',
  鸭: 'y',
  鹅: 'e',
  鱼: 'y',
  虾: 'x',
  蟹: 'x',
  贝: 'b',
  胡: 'h',
  萝: 'l',
  卜: 'b',
  白: 'b',
  红: 'h',
  南: 'n',
  瓜: 'g',
  冬: 'd',
  黄: 'h',
  苦: 'k',
  大: 'd',
  小: 'x',
  绿: 'l',
  青: 'q',
  洋: 'y',
  土: 't',
  番: 'f',
  茄: 'q',
  椒: 'j',
  芹: 'q',
  菠: 'b',
  菜: 'c',
  葱: 'c',
  蒜: 's',
  姜: 'j',
  苹: 'p',
  果: 'g',
  香: 'x',
  蕉: 'j',
  梨: 'l',
  桃: 't',
  杏: 'x',
  李: 'l',
  枣: 'z',
  橘: 'j',
  豆: 'd',
  腐: 'f',
  芽: 'y',
  干: 'g',
  玉: 'y',
  米: 'm',
  面: 'm',
  粉: 'f',
  奶: 'n',
  酸: 's',
  蛋: 'd',
  油: 'y',
  盐: 'y',
  糖: 't',
}

// 快速创建标签相关
const createTagDialogVisible = ref(false)
const creatingTag = ref(false)
const newTagForm = reactive({
  name: '',
  description: '',
  color: '',
})

const formData = reactive<IngredientForm>({
  id: props.ingredient?.id,
  name: props.ingredient?.name || '',
  type: props.ingredient?.type || IngredientType.FOOD,
  procurementStrategy: ((props.ingredient?.type || IngredientType.FOOD) ===
  IngredientType.PACKAGING
    ? getDefaultProcurementStrategyForType(IngredientType.PACKAGING)
    : props.ingredient?.procurementStrategy ||
      getDefaultProcurementStrategyForType(
        props.ingredient?.type || IngredientType.FOOD,
      )) as IngredientProcurementStrategy,
  brand: props.ingredient?.brand || '',
  productModel: props.ingredient?.productModel || '',
  purchaseChannel: props.ingredient?.purchaseChannel || '',
  diyEnabled: props.ingredient?.diyEnabled ?? false,
  procurementEnabled: props.ingredient?.procurementEnabled ?? false,
  supplementRetailEnabled: props.ingredient?.supplementRetailEnabled ?? false,
  inventoryTracked: props.ingredient?.inventoryTracked ?? true,
  notes: props.ingredient?.notes || '',
  baseUnit: props.ingredient?.baseUnit || BaseUnit.G,
  baseUnitDisplayName:
    props.ingredient?.baseUnitDisplayName ||
    props.ingredient?.unitDisplayLabel ||
    '',
  weightG: props.ingredient?.weightG ?? undefined,
  maxCapacityG: props.ingredient?.maxCapacityG ?? undefined,
  safetyStock: props.ingredient?.safetyStock ?? undefined,
  physicalForm: props.ingredient?.physicalForm ?? null,
  isOilBased: props.ingredient?.isOilBased ?? false,
  shelfLifeMonths: props.ingredient?.shelfLifeMonths ?? null,
  storageCondition: props.ingredient?.storageCondition ?? '',
  openedShelfLifeDays: props.ingredient?.openedShelfLifeDays ?? null,
  properties:
    props.ingredient?.properties || getDefaultProperties(IngredientType.FOOD),
  nutritionProfile: props.ingredient?.nutritionProfile || null,
  tagIds: props.ingredient?.tagIds || [],
})

const structureAlertDescription = computed(() => {
  if (formData.type === IngredientType.FOOD) {
    return '食材继续通过 DIY制作单推荐商品和生产/采购SKU 管理用户推荐与采购执行；营养数据请在原料列表中通过“营养数据”入口单独编辑。'
  }

  if (formData.type === IngredientType.SUPPLEMENT) {
    return '补剂直接在标准原料上维护产品信息、采购信息与营养数据；营养数据请在原料列表中通过“营养数据”入口单独编辑。'
  }

  return '包材直接在标准原料上维护采购、库存与生产信息，不提供营养数据入口。'
})

/**
 * 采购单位就是 1g / 1ml / 1个 时，单价等于「元/克」，只留 2 位小数会被截成 0.01 / 0.02；
 * 这类原料的输入框放开到 6 位，其余（kg、桶、份）仍是 2 位。
 */
const priceInputPrecision = computed(() =>
  (formData.purchaseToBaseRatio ?? 1) === 1 ? 6 : 2,
)
const priceInputStep = computed(() =>
  priceInputPrecision.value === 6 ? 0.000001 : 0.1,
)

/**
 * 算价信息（2026-11-06「单一来源」改造 · 阶段 D）
 *
 * 价格只剩一个来源：采购报销时写入的档案价。这里只做只读展示：
 * 多少钱一单位、这个价哪来的、哪天变的、多久没变过（>90 天标黄）。
 */
const priceInfo = ref<IngredientPriceBasis | null>(null)
/** 食材成本历史（2026-11-07）：只读，回答「这个成本是哪来的」 */
const ingredientCostHistoryVisible = ref(false)
const ingredientCostHistoryLoading = ref(false)
const ingredientCostHistoryRows = ref<
  Array<{
    id: string
    oldCostPerBaseUnit: number | null
    newCostPerBaseUnit: number
    source: string
    note: string | null
    operatorName: string | null
    createdAt: string
  }>
>([])

async function openIngredientCostHistory() {
  const id = formData.id
  if (!id) return
  ingredientCostHistoryVisible.value = true
  ingredientCostHistoryLoading.value = true
  try {
    const res = await ingredientApi.listIngredientCostHistory(id)
    ingredientCostHistoryRows.value = res?.items ?? []
  } catch (error: any) {
    ElMessage.error(error?.message || '价格历史加载失败')
  } finally {
    ingredientCostHistoryLoading.value = false
  }
}

const baseUnitLabel = computed(
  () => BaseUnitLabels[formData.baseUnit] || formData.baseUnit,
)

/**
 * 成本来源翻译（2026-11-07）。
 * 四个来源对应「这个数是怎么来的」，没有流水时是「未定价」。
 */
const COST_SOURCE_LABELS: Record<string, string> = {
  INIT_FROM_SKU: '建档时按采购商品初始化',
  REIMBURSEMENT: '采购报销回写',
  MANUAL: '后台手工改价',
  MIGRATION: '历史数据折算',
  NONE: '未定价',
}

const formatCostSource = (source?: string | null): string =>
  COST_SOURCE_LABELS[source ?? 'NONE'] ?? '未定价'

/** 距今多久没变过；>90 天标黄，和补剂/包材同一口径 */
const formatCostAge = (info: IngredientPriceBasis | null): string => {
  const days = info?.ageDays
  if (typeof days !== 'number') return '—'
  if (days <= 0) return '今天'
  return `${days} 天前`
}

/** 输入框下方的实时换算，避免「元/克」被写成「元/公斤」还看不出来 */
const formatUnitPricePreview = computed(() => {
  const price = Number(formData.currentPricePerPurchaseUnit ?? 0)
  const ratio = Number(formData.purchaseToBaseRatio ?? 0)
  if (!(price > 0) || !(ratio > 0)) return ''
  return `≈ ${formatAdaptiveUnitCost(price / ratio)} / ${baseUnitLabel.value}`
})

const isPriceStale = computed(() => {
  const days = priceInfo.value?.ageDays
  return typeof days === 'number' && days > 90
})

// 类型特定属性
const foodProperties = reactive<FoodProperties>(
  formData.type === IngredientType.FOOD
    ? (formData.properties as FoodProperties)
    : getDefaultFoodProperties(),
)

/**
 * 可食部的输入/展示按百分比（10–100），存储仍是 0.1–1.0 的比例。
 *
 * 换算只在这一处发生：读库 ×100，写库 ÷100；后端实体与算价仍按比例。
 */
const edibleYieldPercent = computed<number | null>({
  get: () => toEdibleYieldPercent(foodProperties.edible_yield_rate),
  set: (value) => {
    foodProperties.edible_yield_rate = toEdibleYieldRate(value) ?? 0
  },
})

const supplementProperties = reactive<SupplementProperties>(
  formData.type === IngredientType.SUPPLEMENT
    ? {
        ...getDefaultSupplementProperties(),
        ...(formData.properties as SupplementProperties),
      }
    : getDefaultSupplementProperties(),
)
const supplementImageUploading = ref(false)
const supplementImageInput = ref<HTMLInputElement | null>(null)
const persistedSupplementProperties = ref<SupplementProperties>(
  props.ingredient?.type === IngredientType.SUPPLEMENT
    ? {
        ...getDefaultSupplementProperties(),
        ...(props.ingredient.properties as SupplementProperties),
      }
    : getDefaultSupplementProperties(),
)

const packagingProperties = reactive<PackagingProperties>(
  formData.type === IngredientType.PACKAGING
    ? {
        ...getDefaultPackagingProperties(),
        ...(formData.properties as PackagingProperties),
      }
    : getDefaultPackagingProperties(),
)

// 编辑模式判断
const isEdit = computed(() => !!props.ingredient?.id)

// 补剂添加时机选项
const SUPPLEMENT_ADD_TIMING_OPTIONS = Object.entries({
  [SupplementAddTiming.BEFORE_MIXING]: '制作中',
  [SupplementAddTiming.BEFORE_MEAL]: '随餐',
}).map(([value, label]) => ({ value, label }))

const recommendedProductCount = computed(() => recommendedProducts.value.length)
const initialHasActiveRecommendedProduct = computed(
  () =>
    !!props.ingredient &&
    'hasActiveRecommendedProduct' in props.ingredient &&
    !!props.ingredient.hasActiveRecommendedProduct,
)
const hasActiveRecommendedProduct = computed(
  () =>
    recommendedProducts.value.some((product) => product.isActive) ||
    initialHasActiveRecommendedProduct.value,
)
const initialHasActiveProcurementSku = computed(
  () =>
    !!props.ingredient &&
    'hasActiveProcurementSku' in props.ingredient &&
    !!props.ingredient.hasActiveProcurementSku,
)
const hasActiveProcurementSku = computed(
  () =>
    procurementSkus.value.some((product) => product.isActive) ||
    initialHasActiveProcurementSku.value,
)

const typeCapabilities = computed(() =>
  getIngredientTypeCapabilities(formData.type),
)
const formatStaffAddedDate = (value?: string | null) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
/**
 * 采购单位选项（2026-11-11）：唯一来源 = 平台选项字典 `purchase_unit`。
 * 这里以前内联了第三份硬编码清单，和 constants 那份、后端白名单各写一次。
 */
const purchaseUnitDict = ref<Array<{ code: string; baseUnits: string[] }>>([])

const loadPurchaseUnitDict = async () => {
  try {
    const detail = await platformOptionsApi.getSet('purchase_unit')
    purchaseUnitDict.value = (detail.items || [])
      .filter((item) => item.enabled)
      .map((item) => {
        const extra = (item.extra || {}) as { baseUnits?: string[] }
        return {
          code: item.code,
          baseUnits: Array.isArray(extra.baseUnits) ? extra.baseUnits : [],
          sortOrder: item.sortOrder,
        }
      })
      .sort((a: any, b: any) => a.sortOrder - b.sortOrder)
  } catch {
    purchaseUnitDict.value = []
  }
}

const hasLayeredPackaging = computed(
  () => (procurementForm.packaging?.links?.length ?? 0) > 0,
)
const layeredPackagingText = computed(() => {
  const spec = procurementForm.packaging
  if (!spec) return ''
  return formatPackagingText(spec, procurementForm.purchaseUnit)
})

const procurementPurchaseUnitOptions = computed(() => {
  const baseUnit = String(formData.baseUnit || 'G').toUpperCase()
  return purchaseUnitDict.value
    .filter((item) => item.baseUnits.includes(baseUnit))
    .map((item) => item.code)
})
watch(
  () => formData.baseUnit,
  () => {
    if (
      procurementForm.purchaseUnit &&
      !procurementPurchaseUnitOptions.value.includes(procurementForm.purchaseUnit)
    ) {
      procurementForm.purchaseUnit = ''
    }
  },
)
const showStockPolicySection = computed(() =>
  isIngredientInventoryActive({
    type: formData.type,
    procurementEnabled: !!formData.procurementEnabled,
    supplementRetailEnabled: !!formData.supplementRetailEnabled,
  }),
)
const requiresSafetyStock = computed(() =>
  requiresIngredientSafetyStock({
    type: formData.type,
    procurementEnabled: !!formData.procurementEnabled,
    supplementRetailEnabled: !!formData.supplementRetailEnabled,
    inventoryTracked: formData.inventoryTracked !== false,
  }),
)
const stockUnitDisplayLabel = computed(
  () => formData.baseUnitDisplayName?.trim() || baseUnitLabel.value,
)
const showSupplementPurchaseLinkField = computed(() =>
  resolveSupplementPurchaseLinkVisibility({
    type: formData.type,
    diyEnabled: !!formData.diyEnabled,
  }),
)
const showSupplementPurchaseFields = computed(() =>
  resolveSupplementPurchaseFieldsVisibility({
    type: formData.type,
    procurementEnabled: !!formData.procurementEnabled,
    supplementRetailEnabled: !!formData.supplementRetailEnabled,
  }),
)
const supplementPurchaseLink = computed<PurchaseLinkConfig>({
  get: () => {
    if (!supplementProperties.purchase_link) {
      supplementProperties.purchase_link = {
        platform: 'OTHER',
        url: '',
      }
    }
    return supplementProperties.purchase_link
  },
  set: (value) => {
    supplementProperties.purchase_link = value
  },
})

const convertingJdLink = ref(false)

async function handleConvertJdPurchaseLink() {
  const rawUrl = supplementPurchaseLink.value.url?.trim()
  if (!rawUrl) {
    ElMessage.warning('请先粘贴京东联盟短链（u.jd.com）或长链')
    return
  }
  convertingJdLink.value = true
  try {
    const res = await affiliateApi.convertJdLink(rawUrl)
    supplementPurchaseLink.value = {
      ...supplementPurchaseLink.value,
      platform: 'JD',
      url: res.clickUrl,
      sourceUrl: res.sourceUrl,
      jdClickUrl: res.clickUrl,
      convertedAt: res.checkedAt,
      lastCheckedAt: res.checkedAt,
      healthStatus: 'OK',
      healthMessage: null,
    }
    ElMessage.success('已转为长期有效京东推广链接，请记得点击保存')
  } catch (err: any) {
    ElMessage.error(err?.response?.data?.message || err?.message || '京东链接转换失败')
  } finally {
    convertingJdLink.value = false
  }
}

function extractIngredientDiyImageKey(imageUrl?: string | null): string | null {
  if (!imageUrl) return null

  try {
    const parsedUrl = new URL(imageUrl)
    const normalizedPath = parsedUrl.pathname.replace(/^\/+/, '')
    return normalizedPath.includes('ingredient-diy-images/')
      ? normalizedPath
      : null
  } catch {
    const normalizedPath = imageUrl
      .replace(/^https?:\/\/[^/]+\//, '')
      .replace(/^\/+/, '')
    return normalizedPath.includes('ingredient-diy-images/')
      ? normalizedPath
      : null
  }
}

function notifySupplementImageRequiresSavedIngredient() {
  ElMessage.warning('请先保存补剂原料，保存成功后可继续上传产品图片')
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('图片读取失败，请重试'))
    }
    image.src = objectUrl
  })
}

async function cropImageFileToSquare(file: File): Promise<File> {
  const image = await loadImageFromFile(file)
  const side = Math.min(image.width, image.height)
  const offsetX = Math.max(0, (image.width - side) / 2)
  const offsetY = Math.max(0, (image.height - side) / 2)
  const canvas = document.createElement('canvas')
  canvas.width = side
  canvas.height = side
  const ctx = canvas.getContext('2d')

  if (!ctx) {
    throw new Error('图片裁切失败，请重试')
  }

  ctx.drawImage(image, offsetX, offsetY, side, side, 0, 0, side, side)

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) {
          resolve(result)
        } else {
          reject(new Error('图片裁切失败，请重试'))
        }
      },
      'image/jpeg',
      0.92,
    )
  })

  return new File([blob], `ingredient-diy-square-${Date.now()}.jpg`, {
    type: 'image/jpeg',
  })
}

async function deleteIngredientDiyImageByUrl(imageUrl?: string | null) {
  const key = extractIngredientDiyImageKey(imageUrl)
  if (!key) return
  await ingredientApi.deleteIngredientDiyImage(key)
}

function triggerSupplementImagePicker() {
  if (supplementImageUploading.value) return
  supplementImageInput.value?.click()
}

async function handleSupplementImageFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // 允许连续选择同一张图片
  input.value = ''
  if (!file) return
  await handleSupplementImageUpload(file)
}

async function handleSupplementImageUpload(rawFile: File) {
  if (!rawFile.type.startsWith('image/')) {
    ElMessage.error('请上传图片文件')
    return
  }

  if (rawFile.size > 10 * 1024 * 1024) {
    ElMessage.error('图片大小不能超过 10MB')
    return
  }

  const isPersisted = !!props.ingredient?.id
  supplementImageUploading.value = true

  try {
    const previousImageUrl = supplementProperties.image_url || null
    const croppedFile = await cropImageFileToSquare(rawFile)
    const uploaded = await ingredientApi.uploadIngredientDiyImage(croppedFile)
    supplementProperties.image_url = uploaded.url

    if (isPersisted) {
      await persistSupplementImageUrl(uploaded.url)

      // 只有已保存的原料才删旧图；新增/复制新增时旧图属于来源原料
      if (previousImageUrl && previousImageUrl !== uploaded.url) {
        try {
          await deleteIngredientDiyImageByUrl(previousImageUrl)
        } catch (deleteError) {
          console.error(
            'Failed to delete previous supplement DIY image:',
            deleteError,
          )
          ElMessage.warning('新图片已上传，但旧图片删除失败，请稍后重试')
        }
      }
      ElMessage.success('图片已上传并裁切为 1:1 方图')
    } else {
      ElMessage.success('图片已选好，裁切为 1:1 方图；保存原料后生效')
    }
  } catch (error: any) {
    const latestImageUrl = supplementProperties.image_url || null
    supplementProperties.image_url =
      persistedSupplementProperties.value.image_url || null
    if (
      isPersisted &&
      latestImageUrl &&
      latestImageUrl !== persistedSupplementProperties.value.image_url
    ) {
      try {
        await deleteIngredientDiyImageByUrl(latestImageUrl)
      } catch (cleanupError) {
        console.error(
          'Failed to cleanup uploaded supplement DIY image:',
          cleanupError,
        )
      }
    }
    console.error('Failed to upload supplement DIY image:', error)
    ElMessage.error(error?.message || '图片上传失败')
  } finally {
    supplementImageUploading.value = false
  }
}

async function handleRemoveSupplementImage() {
  if (!supplementProperties.image_url) {
    return
  }

  // 新增/复制新增时，图片尚未保存到数据库，直接清掉表单里的预览即可
  if (!props.ingredient?.id) {
    supplementProperties.image_url = null
    return
  }

  supplementImageUploading.value = true
  try {
    const previousImageUrl = supplementProperties.image_url
    supplementProperties.image_url = null
    await persistSupplementImageUrl(null)
    await deleteIngredientDiyImageByUrl(previousImageUrl)
    ElMessage.success('图片已删除')
  } catch (error: any) {
    supplementProperties.image_url =
      persistedSupplementProperties.value.image_url || null
    console.error('Failed to remove supplement DIY image:', error)
    ElMessage.error(error?.message || '删除图片失败')
  } finally {
    supplementImageUploading.value = false
  }
}

// 方法
function getDefaultProperties(
  type: IngredientType,
): FoodProperties | SupplementProperties | PackagingProperties {
  switch (type) {
    case IngredientType.FOOD:
      return getDefaultFoodProperties()
    case IngredientType.SUPPLEMENT:
      return getDefaultSupplementProperties()
    case IngredientType.PACKAGING:
      return getDefaultPackagingProperties()
  }
}

function getDefaultFoodProperties(): FoodProperties {
  return {
    cfct_class: '',
    edible_yield_rate: 1.0,
    main_nutrients_desc: '',
  }
}

function getDefaultSupplementProperties(): SupplementProperties {
  return {
    category_type: '',
    display_unit: '',
    supplier_name: null,
    purchase_link: {
      platform: 'OTHER',
      url: '',
    },
    image_url: null,
    marketing_highlights: {},
    production_loss_rate: undefined,
  }
}

function cloneSupplementProperties(
  properties?: SupplementProperties | null,
): SupplementProperties {
  return {
    ...getDefaultSupplementProperties(),
    ...(properties || {}),
    purchase_link: properties?.purchase_link
      ? { ...properties.purchase_link }
      : undefined,
    marketing_highlights: properties?.marketing_highlights
      ? { ...properties.marketing_highlights }
      : {},
  }
}

function buildPersistedSupplementPropertiesPatch(
  imageUrl: string | null,
): SupplementProperties {
  return {
    ...cloneSupplementProperties(persistedSupplementProperties.value),
    image_url: imageUrl,
  }
}

async function persistSupplementImageUrl(imageUrl: string | null) {
  if (!props.ingredient?.id) {
    throw new Error('请先保存补剂原料，再上传产品图片')
  }

  const nextProperties = buildPersistedSupplementPropertiesPatch(imageUrl)
  await ingredientApi.update(props.ingredient.id, {
    properties: nextProperties,
  })
  persistedSupplementProperties.value =
    cloneSupplementProperties(nextProperties)
  formData.properties = nextProperties
}

function getDefaultPackagingProperties(): PackagingProperties {
  return {
    is_consumable: true,
    supplier_name: null,
  }
}

function getTypeSpecificTitle() {
  switch (formData.type) {
    case IngredientType.FOOD:
      return '食材属性'
    case IngredientType.SUPPLEMENT:
      return '补剂属性'
    case IngredientType.PACKAGING:
      return '包材属性'
  }
}

function getResolvedFoodPurchaseUnit() {
  return formData.baseUnitDisplayName || BaseUnitLabels[formData.baseUnit] || ''
}

function getSingleLayerPurchaseUnit() {
  return formData.purchaseUnit?.trim() || ''
}

function sanitizeTopLevelFieldsForFood() {
  formData.brand = ''
  formData.productModel = ''
  formData.purchaseChannel = ''
  formData.diyEnabled = false
  formData.purchaseUnit = getResolvedFoodPurchaseUnit()
  // 2026-11-07：成本与换算归采购结算管，表单既不改也不下发（见 buildSubmitPayload）
}

function sanitizeTypeSpecificPayload() {
  if (formData.type === IngredientType.FOOD) {
    sanitizeTopLevelFieldsForFood()
    return
  }

  if (formData.type === IngredientType.SUPPLEMENT) {
    return
  }

  formData.diyEnabled = false
  formData.procurementStrategy =
    IngredientProcurementStrategy.STOCK_REPLENISHMENT
  formData.nutritionProfile = null
}

function handleTypeChange() {
  // 切换类型时，重置特定属性为默认值
  const defaultProps = getDefaultProperties(formData.type)
  formData.properties = defaultProps
  formData.procurementStrategy = getDefaultProcurementStrategyForType(
    formData.type,
  ) as IngredientProcurementStrategy
  if (!typeCapabilities.value.supportsChildSkus) {
    clearIngredientSkuLists()
  }
  if (formData.type === IngredientType.PACKAGING) {
    formData.nutritionProfile = null
    formData.diyEnabled = false
  }
  if (formData.type === IngredientType.FOOD) {
    sanitizeTopLevelFieldsForFood()
  }

  // 更新响应式对象
  if (formData.type === IngredientType.FOOD) {
    Object.assign(foodProperties, defaultProps)
  } else if (formData.type === IngredientType.SUPPLEMENT) {
    Object.assign(supplementProperties, defaultProps)
  } else if (formData.type === IngredientType.PACKAGING) {
    Object.assign(packagingProperties, defaultProps)
  }
}

function handleBaseUnitChange() {
  // 当切换baseUnit时，处理density字段
  if (formData.type === IngredientType.FOOD) {
    if (formData.baseUnit !== BaseUnit.ML) {
      // 如果不是ML类型，清除density字段以避免验证问题
      delete foodProperties.density_g_per_ml
    }
  }
}

function syncProperties() {
  if (formData.type === IngredientType.FOOD) {
    formData.properties = { ...foodProperties }
  } else if (formData.type === IngredientType.SUPPLEMENT) {
    const purchaseUrl = supplementProperties.purchase_link?.url?.trim()
    const rawPurchaseLink = supplementProperties.purchase_link
    const normalizedPurchaseLink =
      purchaseUrl
        ? {
            platform: rawPurchaseLink?.platform || 'WEBVIEW',
            url: purchaseUrl,
            ...(rawPurchaseLink?.platform === 'JD' &&
            rawPurchaseLink?.jdClickUrl === purchaseUrl
              ? {
                  sourceUrl: rawPurchaseLink.sourceUrl,
                  jdClickUrl: rawPurchaseLink.jdClickUrl,
                  convertedAt: rawPurchaseLink.convertedAt,
                  lastCheckedAt: rawPurchaseLink.lastCheckedAt,
                  healthStatus: rawPurchaseLink.healthStatus,
                  healthMessage: rawPurchaseLink.healthMessage ?? null,
                }
              : {}),
          }
        : undefined
    supplementProperties.active_nutrients =
      buildSupplementActiveNutrientsFromNutritionProfile(
        formData.nutritionProfile,
        supplementProperties.active_nutrients,
      )
    formData.properties = {
      ...supplementProperties,
      purchase_link: normalizedPurchaseLink,
    }
  } else if (formData.type === IngredientType.PACKAGING) {
    formData.properties = {
      ...packagingProperties,
      supplier_name: packagingProperties.supplier_name?.trim() || null,
      linked_item_id: packagingProperties.linked_item_id?.trim() || undefined,
    }
  }
}

// Load tags
const loadTags = async () => {
  try {
    allTags.value = await ingredientTagApi.list()
  } catch (error: any) {
    console.error('Failed to load tags:', error)
  }
}

// Load all ingredients for duplicate-name/pricing-group suggestions
const loadIngredients = async () => {
  try {
    allIngredients.value = await ingredientApi.list()
  } catch (error: any) {
    console.error('Failed to load ingredients:', error)
  }
}

// 拼音转换函数（转首字母）
const convertToPinyin = (text: string): string => {
  let result = ''
  for (const char of text) {
    result += PINYIN_MAP[char] || char
  }
  return result.toLowerCase()
}

// Levenshtein距离算法（计算字符串相似度）
const calculateSimilarity = (str1: string, str2: string): number => {
  const len1 = str1.length
  const len2 = str2.length

  if (len1 === 0) return len2 === 0 ? 1 : 0
  if (len2 === 0) return 0

  const matrix = Array.from({ length: len1 + 1 }, (_, index) =>
    Array.from({ length: len2 + 1 }, () => 0),
  )
  for (let i = 0; i <= len1; i++) {
    matrix[i]![0] = i
  }
  for (let j = 0; j <= len2; j++) {
    matrix[0]![j] = j
  }

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = str1[i - 1] === str2[j - 1] ? 0 : 1
      matrix[i]![j] = Math.min(
        matrix[i - 1]![j]! + 1,
        matrix[i]![j - 1]! + 1,
        matrix[i - 1]![j - 1]! + cost,
      )
    }
  }

  const maxLen = Math.max(len1, len2)
  return 1 - matrix[len1]![len2]! / maxLen
}

// 查询原料（支持拼音首字母搜索）
const querySearchIngredients = (queryString: string, cb: any) => {
  if (!queryString || queryString.length < 1) {
    cb([])
    return
  }

  const searchLower = queryString.toLowerCase()
  const results: Array<{ value: string; item: Ingredient }> = []
  const addedNames = new Set<string>() // 用于追踪已添加的名称，去重

  allIngredients.value.forEach((ingredient) => {
    // 排除当前编辑的原料
    if (formData.id && ingredient.id === formData.id) return

    // 检查名称是否已经添加过（去重）
    if (addedNames.has(ingredient.name)) return

    // 完全匹配
    if (ingredient.name.toLowerCase().includes(searchLower)) {
      results.push({ value: ingredient.name, item: ingredient })
      addedNames.add(ingredient.name) // 标记名称为已添加
      return
    }

    // 拼音首字母匹配
    const pinyin = convertToPinyin(ingredient.name)
    if (pinyin.includes(searchLower)) {
      results.push({ value: ingredient.name, item: ingredient })
      addedNames.add(ingredient.name) // 标记名称为已添加
    }
  })

  cb(results.slice(0, 10)) // 限制最多显示10条
}

// 处理原料输入，检测相似原料
const handleIngredientInput = (value: string) => {
  if (!value || value.length < 2) {
    similarIngredients.value = []
    return
  }

  const similarities: Array<{ id: string; name: string; similarity: number }> =
    []

  allIngredients.value.forEach((ingredient) => {
    // 排除当前编辑的原料
    if (formData.id && ingredient.id === formData.id) return

    // 排除完全相同的名称
    if (ingredient.name === value) return

    // 计算相似度
    const similarity = calculateSimilarity(value, ingredient.name)

    // 相似度大于60%才提示
    if (similarity > 0.6) {
      similarities.push({
        id: ingredient.id,
        name: ingredient.name,
        similarity,
      })
    }
  })

  // 按相似度排序，取前3个
  similarIngredients.value = similarities
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3)
}

// 处理原料选择
const handleIngredientSelect = (item: any) => {
  similarIngredients.value = []
}

// 标签选择相关方法
const toggleTag = (tagId: string) => {
  const index = selectedTagIds.value.indexOf(tagId)
  if (index > -1) {
    selectedTagIds.value.splice(index, 1)
  } else {
    selectedTagIds.value.push(tagId)
  }
}

const selectAllTags = () => {
  selectedTagIds.value = allTags.value.map((tag) => tag.id)
  ElMessage.success('已选中所有标签')
}

const clearAllTags = () => {
  selectedTagIds.value = []
  ElMessage.info('已取消所有选中')
}

// 快速创建标签相关方法
const showCreateTagDialog = () => {
  // 重置表单
  newTagForm.name = ''
  newTagForm.description = ''
  newTagForm.color = ''
  createTagDialogVisible.value = true
}

const handleCreateTag = async () => {
  // 验证
  if (!newTagForm.name.trim()) {
    ElMessage.warning('请输入标签名称')
    return
  }

  try {
    creatingTag.value = true

    const createData: CreateTagDto = {
      name: newTagForm.name.trim(),
      description: newTagForm.description.trim() || null,
      color: newTagForm.color || null,
    }

    const newTag = await ingredientTagApi.create(createData)

    // 重新加载标签列表
    await loadTags()

    // 自动选中新创建的标签
    selectedTagIds.value.push(newTag.id)

    // 关闭对话框
    createTagDialogVisible.value = false
    ElMessage.success(`标签"${newTag.name}"创建成功并已选中`)
  } catch (error: any) {
    console.error('Failed to create tag:', error)
    ElMessage.error(error?.message || '创建标签失败')
  } finally {
    creatingTag.value = false
  }
}

// Watch for tagIds changes
watch(selectedTagIds, (newIds) => {
  formData.tagIds = newIds
})

// Watch for ingredient changes
watch(
  () => props.ingredient,
  (newIngredient, oldIngredient) => {
    // 只在从编辑切换到新增时重置表单
    if (oldIngredient && !newIngredient) {
      // ✅ 修复：当新增原料时，重置表单数据（清除 id 等字段）
      formData.id = undefined
      priceInfo.value = null
      formData.name = ''
      formData.type = IngredientType.FOOD
      formData.procurementStrategy =
        getDefaultProcurementStrategyForType(IngredientType.FOOD) as IngredientProcurementStrategy
      formData.brand = ''
      formData.productModel = ''
      formData.purchaseChannel = ''
      formData.diyEnabled = false
      formData.procurementEnabled = false
      formData.supplementRetailEnabled = false
      formData.inventoryTracked = true
      formData.notes = ''
      formData.baseUnit = BaseUnit.G
      formData.baseUnitDisplayName = ''
      formData.purchaseUnit = ''
      formData.purchaseToBaseRatio = undefined
      formData.currentPricePerPurchaseUnit = undefined
      formData.weightG = undefined
      formData.maxCapacityG = undefined
      formData.safetyStock = undefined
      formData.physicalForm = null
      formData.isOilBased = false
      formData.shelfLifeMonths = null
      formData.storageCondition = ''
      formData.openedShelfLifeDays = null
      formData.properties = getDefaultProperties(IngredientType.FOOD)
      formData.nutritionProfile = null
      formData.tagIds = []

      // 重置类型特定属性
      Object.assign(foodProperties, getDefaultFoodProperties())
      Object.assign(supplementProperties, getDefaultSupplementProperties())
      persistedSupplementProperties.value = cloneSupplementProperties(
        getDefaultSupplementProperties(),
      )
      Object.assign(packagingProperties, getDefaultPackagingProperties())

      // 重置其他状态
      selectedTagIds.value = []
      similarIngredients.value = []
      clearIngredientSkuLists()
      pendingProposals.value = []
      selectedAllergenTagIds.value = []
      suggestedAllergens.value = []
      allergensDirty.value = false
      baseUnitLockReason.value = ''

      // 清除表单验证状态
      nextTick(() => {
        formRef.value?.clearValidate()
      })
    } else if (newIngredient) {
      // ✅ 重置相似原料提示和单位提示
      similarIngredients.value = []

      Object.assign(formData, newIngredient)
      formData.inventoryTracked = newIngredient.inventoryTracked ?? true
      formData.supplementRetailEnabled =
        newIngredient.supplementRetailEnabled ?? false
      formData.physicalForm = newIngredient.physicalForm ?? null
      formData.isOilBased = newIngredient.isOilBased ?? false
      formData.shelfLifeMonths = newIngredient.shelfLifeMonths ?? null
      formData.storageCondition = newIngredient.storageCondition ?? ''
      formData.openedShelfLifeDays = newIngredient.openedShelfLifeDays ?? null
      formData.safetyStock = newIngredient.safetyStock ?? undefined
      // priceBasis 只在详情接口返回，表单类型里没有
      priceInfo.value = (newIngredient as Ingredient).priceBasis ?? null
      formData.baseUnitDisplayName =
        newIngredient.baseUnitDisplayName ||
        newIngredient.unitDisplayLabel ||
        ''
      formData.nutritionProfile = newIngredient.nutritionProfile || null

      // Update type-specific properties
      if (newIngredient.type === IngredientType.FOOD) {
        Object.assign(
          foodProperties,
          getDefaultFoodProperties(),
          newIngredient.properties as FoodProperties,
        )
      } else if (newIngredient.type === IngredientType.SUPPLEMENT) {
        Object.assign(
          supplementProperties,
          getDefaultSupplementProperties(),
          newIngredient.properties as SupplementProperties,
        )
        persistedSupplementProperties.value = cloneSupplementProperties(
          newIngredient.properties as SupplementProperties,
        )
      } else if (newIngredient.type === IngredientType.PACKAGING) {
        Object.assign(
          packagingProperties,
          getDefaultPackagingProperties(),
          newIngredient.properties as PackagingProperties,
        )
      }

      // Update selected tag IDs
      if (newIngredient.tagIds) {
        selectedTagIds.value = newIngredient.tagIds
      }

      // 清除表单验证状态
      nextTick(() => {
        formRef.value?.clearValidate()
      })

      // 重新加载 SKU 列表（切换原料时）
      allergensDirty.value = false
      loadIngredientSkuLists()
      void loadWorkbenchContext()
    } else {
      clearIngredientSkuLists()
    }

    // Reload ingredient master data whenever form is opened
    loadIngredients()
  },
)

// ==================== DIY制作单推荐商品管理 ====================
const recommendedProducts = ref<RecommendedProduct[]>([])
const rpDialogVisible = ref(false)
const rpEditingId = ref<string | null>(null)
const rpSaving = ref(false)
const rpImageUploading = ref(false)
const rpPersistedImageUrl = ref<string | null>(null)
const rpImageCommitted = ref(false)
const procurementSkus = ref<ProcurementSku[]>([])
const procurementDialogVisible = ref(false)
const procurementEditingId = ref<string | null>(null)
const procurementSaving = ref(false)
const priceHistoryDialogVisible = ref(false)
const priceHistoryLoading = ref(false)
const priceHistorySku = ref<ProcurementSku | null>(null)
const priceHistoryRows = ref<ProcurementSkuPriceHistory[]>([])
const skuBrandSuggestions = ref<string[]>([])
const skuChannelSuggestions = ref<string[]>([])

const getPriceHistorySourceText = (
  value: ProcurementSkuPriceHistorySource,
) => {
  const sourceMap: Record<ProcurementSkuPriceHistorySource, string> = {
    MANUAL: '手动录入',
    REIMBURSEMENT: '报销确认',
    ROLLBACK: '价格回退',
  }
  return sourceMap[value] || value
}

const getPriceHistorySourceTag = (
  value: ProcurementSkuPriceHistorySource,
) => {
  const tagMap: Record<ProcurementSkuPriceHistorySource, string> = {
    MANUAL: 'info',
    REIMBURSEMENT: 'success',
    ROLLBACK: 'warning',
  }
  return tagMap[value] || ''
}

const rpForm = reactive({
  name: '',
  brand: '',
  productModel: '',
  purchaseChannel: '',
  purchaseLinkPlatform: 'TAOBAO' as string,
  purchaseLinkUrl: '',
  imageUrl: '',
  isActive: true,
  sortOrder: 0,
})

const purchaseChannelOptions = ref<PublicOptionItem[]>([])
const skuPurchaseChannelOptions = computed(() => {
  const list = purchaseChannelOptions.value.map((item) => ({
    label: item.label,
    value: item.code,
  }))
  const current = procurementForm.purchaseChannel.trim()
  if (current && !list.some((item) => item.value === current)) {
    list.push({ label: current, value: current })
  }
  return list
})

/**
 * 渠道下拉的选项（2026-11-05 第二步）：只能从字典里选。
 * 编辑一条老数据时，如果它的值已经不在字典里（历史写法），
 * 临时把它作为一个「旧值」选项带出来，避免一保存就把渠道改没了。
 */
function channelSelectOptions(current: string | null | undefined) {
  const list = purchaseChannelOptions.value.map((item) => ({
    label: item.label,
    value: item.code,
  }))
  const value = (current || '').trim()
  if (value && !list.some((item) => item.value === value)) {
    list.push({ label: `${value}（旧值）`, value })
  }
  return list
}

async function loadPurchaseChannelOptions() {
  try {
    purchaseChannelOptions.value = await fetchPublicOptionSet('purchase_channel')
  } catch {
    purchaseChannelOptions.value = []
  }
}

const procurementForm = reactive({
  name: '',
  brand: '',
  productModel: '',
  purchaseChannel: '',
  purchaseUnit: '',
  purchaseToBaseRatio: undefined as number | undefined,
  /** 已有的包装层级（2026-11-11）：多层的商品保存时必须原样回传，不能压成单层 */
  packaging: null as null | {
    links: Array<{ count: number; unit: string }>
    amount: number
    amountUnit: 'G' | 'ML' | 'PCS'
    amountLabel?: string
    printedText?: string
  },
  currentPurchasePrice: undefined as number | undefined,
  openingStock: undefined as number | undefined,
  notes: '',
  isActive: true,
  safetyStock: undefined as number | undefined,
  reorderPoint: undefined as number | undefined,
  targetStock: undefined as number | undefined,
})

const clearIngredientSkuLists = () => {
  recommendedProducts.value = []
  procurementSkus.value = []
}

const normalizeSuggestionText = (value: string) => value.trim()

const sortSuggestionMatches = (queryString: string, values: string[]) => {
  const normalizedQuery = normalizeSuggestionText(queryString).toLowerCase()
  const normalizedValues = Array.from(
    new Set(
      values.map(normalizeSuggestionText).filter((value) => value.length > 0),
    ),
  )

  if (!normalizedQuery) {
    return normalizedValues
      .slice()
      .sort((left, right) => left.localeCompare(right))
      .slice(0, 10)
  }

  const prefixMatches = normalizedValues.filter((value) =>
    value.toLowerCase().startsWith(normalizedQuery),
  )
  const includeMatches = normalizedValues.filter(
    (value) =>
      !value.toLowerCase().startsWith(normalizedQuery) &&
      value.toLowerCase().includes(normalizedQuery),
  )

  return [...prefixMatches, ...includeMatches]
    .sort((left, right) => {
      const leftStartsWith = left.toLowerCase().startsWith(normalizedQuery)
      const rightStartsWith = right.toLowerCase().startsWith(normalizedQuery)
      if (leftStartsWith !== rightStartsWith) {
        return leftStartsWith ? -1 : 1
      }
      return left.localeCompare(right)
    })
    .slice(0, 10)
}

const querySearchSkuBrands = (
  queryString: string,
  cb: (results: Array<{ value: string }>) => void,
) => {
  cb(
    sortSuggestionMatches(queryString, skuBrandSuggestions.value).map(
      (value) => ({ value }),
    ),
  )
}

const querySearchSkuChannels = (
  queryString: string,
  cb: (results: Array<{ value: string }>) => void,
) => {
  cb(
    sortSuggestionMatches(queryString, skuChannelSuggestions.value).map(
      (value) => ({ value }),
    ),
  )
}

const loadSkuSuggestions = async () => {
  try {
    const [brands, channels] = await Promise.all([
      ingredientApi.listBrandSuggestions(),
      ingredientApi.listPurchaseChannelSuggestions(),
    ])
    skuBrandSuggestions.value = brands
    skuChannelSuggestions.value = channels
  } catch (e) {
    console.error('Failed to load sku suggestions:', e)
  }
}

const loadRecommendedProducts = async () => {
  if (
    !props.ingredient?.id ||
    !shouldLoadChildSkuData(formData.type, isEdit.value)
  ) {
    recommendedProducts.value = []
    return
  }
  try {
    recommendedProducts.value = await ingredientApi.listRecommendedProducts(
      props.ingredient.id,
    )
  } catch (e: any) {
    console.error('Failed to load purchase SKUs:', e)
  }
}

const loadProcurementSkus = async () => {
  if (
    !props.ingredient?.id ||
    !shouldLoadChildSkuData(formData.type, isEdit.value)
  ) {
    procurementSkus.value = []
    return
  }
  try {
    procurementSkus.value = await ingredientApi.listProcurementSkus(
      props.ingredient.id,
    )
  } catch (e: any) {
    console.error('Failed to load procurement skus:', e)
  }
}

const formatCurrency = (value?: number | null) => {
  if (value === null || value === undefined) {
    return '-'
  }
  return `¥${Number(value).toFixed(2)}`
}

const formatDateTime = (dateStr?: string | null) => {
  if (!dateStr) return '-'
  const date = new Date(dateStr)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${year}-${month}-${day} ${hours}:${minutes}`
}

const shortId = (value?: string | null) => {
  if (!value) return '-'
  return value.length <= 8 ? value : `${value.slice(0, 8)}...`
}

const loadProcurementPriceHistory = async () => {
  if (!props.ingredient?.id || !priceHistorySku.value) {
    priceHistoryRows.value = []
    return
  }

  priceHistoryLoading.value = true
  try {
    priceHistoryRows.value = await ingredientApi.listProcurementSkuPriceHistory(
      props.ingredient.id,
      priceHistorySku.value.id,
    )
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || e?.message || '价格历史加载失败')
  } finally {
    priceHistoryLoading.value = false
  }
}

const openProcurementPriceHistory = async (sku: ProcurementSku) => {
  priceHistorySku.value = sku
  priceHistoryRows.value = []
  priceHistoryDialogVisible.value = true
  await loadProcurementPriceHistory()
}

const rollbackProcurementSkuPrice = async (
  history: ProcurementSkuPriceHistory,
) => {
  if (!props.ingredient?.id || !priceHistorySku.value) return

  try {
    await ElMessageBox.confirm(
      `确认将当前采购价回退到 ${formatCurrency(history.newPrice)}？`,
      '回退生效采购价',
      {
        type: 'warning',
        confirmButtonText: '确认回退',
        cancelButtonText: '取消',
      },
    )
    await ingredientApi.rollbackProcurementSkuPrice(
      props.ingredient.id,
      priceHistorySku.value.id,
      history.id,
    )
    ElMessage.success('生效采购价已回退')
    await Promise.all([loadProcurementSkus(), loadProcurementPriceHistory()])
  } catch (e: any) {
    if (e === 'cancel' || e === 'close') {
      return
    }
    ElMessage.error(e?.response?.data?.message || e?.message || '价格回退失败')
  }
}

const loadIngredientSkuLists = async () => {
  if (!shouldLoadChildSkuData(formData.type, isEdit.value)) {
    clearIngredientSkuLists()
    return
  }
  await Promise.all([loadRecommendedProducts(), loadProcurementSkus()])
}

const openRpDialog = (rp?: RecommendedProduct) => {
  if (!typeCapabilities.value.supportsChildSkus) {
    ElMessage.warning('当前类型不再维护DIY制作单推荐商品')
    return
  }
  rpImageCommitted.value = false
  if (rp) {
    rpEditingId.value = rp.id
    rpForm.name = rp.name
    rpForm.brand = rp.brand || ''
    rpForm.productModel = rp.productModel || ''
    rpForm.purchaseChannel = rp.purchaseChannel || ''
    rpForm.purchaseLinkPlatform = rp.purchaseLink?.platform || 'TAOBAO'
    rpForm.purchaseLinkUrl = rp.purchaseLink?.url || ''
    rpForm.imageUrl = rp.imageUrl || ''
    rpForm.isActive = rp.isActive
    rpForm.sortOrder = rp.sortOrder
    rpPersistedImageUrl.value = rp.imageUrl || null
  } else {
    rpEditingId.value = null
    rpForm.name = ''
    rpForm.brand = ''
    rpForm.productModel = ''
    rpForm.purchaseChannel = ''
    rpForm.purchaseLinkPlatform = 'TAOBAO'
    rpForm.purchaseLinkUrl = ''
    rpForm.imageUrl = ''
    rpForm.isActive = true
    rpForm.sortOrder = 0
    rpPersistedImageUrl.value = null
  }
  rpDialogVisible.value = true
}

const openProcurementDialog = (sku?: ProcurementSku) => {
  if (!typeCapabilities.value.supportsChildSkus) {
    ElMessage.warning('当前类型不再维护生产/采购SKU')
    return
  }
  if (sku) {
    procurementEditingId.value = sku.id
    procurementForm.name = sku.name
    procurementForm.brand = sku.brand || ''
    procurementForm.productModel = sku.productModel || ''
    procurementForm.purchaseChannel = sku.purchaseChannel || ''
    procurementForm.purchaseUnit = sku.purchaseUnit || ''
    procurementForm.purchaseToBaseRatio = sku.purchaseToBaseRatio ?? undefined
    // 多层的商品必须把原层级带上，否则保存时会被压成"一箱=5000克"
    procurementForm.packaging = (sku as any).packaging ?? null
    procurementForm.currentPurchasePrice = sku.currentPurchasePrice ?? undefined
    procurementForm.openingStock = undefined
    procurementForm.notes = sku.notes || ''
    procurementForm.isActive = sku.isActive
    procurementForm.safetyStock = sku.safetyStock ?? undefined
    procurementForm.reorderPoint = sku.reorderPoint ?? undefined
    procurementForm.targetStock = sku.targetStock ?? undefined
  } else {
    procurementEditingId.value = null
    procurementForm.name = ''
    procurementForm.brand = ''
    procurementForm.productModel = ''
    procurementForm.purchaseChannel = ''
    procurementForm.purchaseUnit = ''
    procurementForm.purchaseToBaseRatio = undefined
    procurementForm.packaging = null
    procurementForm.currentPurchasePrice = undefined
    procurementForm.openingStock = undefined
    procurementForm.notes = ''
    procurementForm.isActive = true
    procurementForm.safetyStock = undefined
    procurementForm.reorderPoint = undefined
    procurementForm.targetStock = undefined
  }
  procurementDialogVisible.value = true
}

async function cleanupUncommittedRpImage() {
  const currentImageUrl = rpForm.imageUrl || null
  if (!currentImageUrl || currentImageUrl === rpPersistedImageUrl.value) {
    return
  }

  try {
    await deleteIngredientDiyImageByUrl(currentImageUrl)
  } catch (error) {
    console.error('Failed to cleanup uncommitted recommendation image:', error)
  }
}

const handleRpDialogClosed = async () => {
  if (!rpImageCommitted.value) {
    await cleanupUncommittedRpImage()
  }
  rpPersistedImageUrl.value = null
  rpImageCommitted.value = false
  rpImageUploading.value = false
}

const handleRpImageUpload: UploadProps['beforeUpload'] = async (rawFile) => {
  if (!rawFile.type.startsWith('image/')) {
    ElMessage.error('请上传图片文件')
    return false
  }

  if (rawFile.size > 10 * 1024 * 1024) {
    ElMessage.error('图片大小不能超过 10MB')
    return false
  }

  rpImageUploading.value = true
  try {
    const previousImageUrl = rpForm.imageUrl || null
    const croppedFile = await cropImageFileToSquare(rawFile as File)
    const uploaded = await ingredientApi.uploadIngredientDiyImage(croppedFile)
    rpForm.imageUrl = uploaded.url

    if (
      previousImageUrl &&
      previousImageUrl !== rpPersistedImageUrl.value &&
      previousImageUrl !== uploaded.url
    ) {
      try {
        await deleteIngredientDiyImageByUrl(previousImageUrl)
      } catch (deleteError) {
        console.error(
          'Failed to delete previous uncommitted recommendation image:',
          deleteError,
        )
        ElMessage.warning('新图片已上传，但旧图片删除失败，请稍后重试')
      }
    }

    ElMessage.success('图片已上传并裁切为 1:1 方图')
  } catch (error: any) {
    console.error('Failed to upload recommendation image:', error)
    ElMessage.error(error?.message || '图片上传失败')
  } finally {
    rpImageUploading.value = false
  }

  return false
}

const handleRemoveRpImage = async () => {
  const currentImageUrl = rpForm.imageUrl || null
  if (!currentImageUrl) {
    return
  }

  if (currentImageUrl === rpPersistedImageUrl.value) {
    rpForm.imageUrl = ''
    ElMessage.success('已移除图片，保存后生效')
    return
  }

  rpImageUploading.value = true
  try {
    await deleteIngredientDiyImageByUrl(currentImageUrl)
    rpForm.imageUrl = ''
    ElMessage.success('图片已删除')
  } catch (error: any) {
    console.error('Failed to remove uncommitted recommendation image:', error)
    ElMessage.error(error?.message || '删除图片失败')
  } finally {
    rpImageUploading.value = false
  }
}

const saveRp = async () => {
  if (!rpForm.name) {
    ElMessage.warning('请输入 SKU 名称')
    return
  }
  if (!props.ingredient?.id) return

  const purchaseLinkUrl = rpForm.purchaseLinkUrl.trim()
  const purchaseLink = purchaseLinkUrl
    ? {
        platform: rpForm.purchaseLinkPlatform,
        url: purchaseLinkUrl,
      }
    : undefined

  const data: RecommendedProductForm = {
    name: rpForm.name,
    brand: rpForm.brand || undefined,
    productModel: rpForm.productModel || undefined,
    purchaseChannel: rpForm.purchaseChannel || undefined,
    purchaseLink: purchaseLink as any,
    imageUrl: rpForm.imageUrl || null,
    isActive: rpForm.isActive,
    sortOrder: rpForm.sortOrder,
  }

  rpSaving.value = true
  try {
    const previousPersistedImageUrl = rpPersistedImageUrl.value
    const currentImageUrl = rpForm.imageUrl || null
    if (rpEditingId.value) {
      await ingredientApi.updateRecommendedProduct(
        props.ingredient.id,
        rpEditingId.value,
        data,
      )
      ElMessage.success('DIY制作单推荐商品已更新')
    } else {
      await ingredientApi.createRecommendedProduct(props.ingredient.id, data)
      ElMessage.success('DIY制作单推荐商品已创建')
    }

    if (
      previousPersistedImageUrl &&
      previousPersistedImageUrl !== currentImageUrl
    ) {
      try {
        await deleteIngredientDiyImageByUrl(previousPersistedImageUrl)
      } catch (deleteError) {
        console.error(
          'Failed to delete previous persisted recommendation image:',
          deleteError,
        )
        ElMessage.warning('商品已保存，但旧图片删除失败，请稍后重试')
      }
    }

    rpPersistedImageUrl.value = currentImageUrl
    rpImageCommitted.value = true
    rpDialogVisible.value = false
    await Promise.all([loadRecommendedProducts(), loadSkuSuggestions()])
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || e?.message || '操作失败')
  } finally {
    rpSaving.value = false
  }
}

const saveProcurementSku = async () => {
  if (!procurementForm.name.trim()) {
    ElMessage.warning('请输入 SKU 名称')
    return
  }
  if (!props.ingredient?.id) return

  const data: ProcurementSkuForm = {
    name: procurementForm.name.trim(),
    brand: normalizeProcurementSkuOptionalText(procurementForm.brand),
    productModel: normalizeProcurementSkuOptionalText(
      procurementForm.productModel,
    ),
    purchaseChannel: normalizeProcurementSkuOptionalText(
      procurementForm.purchaseChannel,
    ),
    purchaseUnit: normalizeProcurementSkuOptionalText(
      procurementForm.purchaseUnit,
    ),
    /**
     * 层级是唯一事实（2026-11-11，终审修）：
     * 商品本来就是多层（1 箱 = 10 捆 × 500 克）时，这里必须**原样回传**，
     * 否则"只改个价"也会把中间层拍平，后台从此只能在单层里改。
     * 只有单层商品才按"单位 + 倍数"折。
     */
    packaging: hasLayeredPackaging.value && procurementForm.packaging
      ? {
          ...procurementForm.packaging,
          printedText:
            normalizeProcurementSkuOptionalText(procurementForm.productModel) ?? undefined,
        }
      : legacyPackaging(
          procurementForm.purchaseToBaseRatio,
          formData.baseUnit,
          normalizeProcurementSkuOptionalText(procurementForm.productModel),
        ),
    currentPurchasePrice: procurementForm.currentPurchasePrice ?? null,
    ...(procurementEditingId.value
      ? {}
      : { openingStock: procurementForm.openingStock ?? null }),
    notes: normalizeProcurementSkuOptionalText(procurementForm.notes),
    isActive: procurementForm.isActive,
  }

  procurementSaving.value = true
  try {
    if (procurementEditingId.value) {
      await ingredientApi.updateProcurementSku(
        props.ingredient.id,
        procurementEditingId.value,
        data,
      )
      ElMessage.success('生产/采购SKU 已更新')
    } else {
      await ingredientApi.createProcurementSku(props.ingredient.id, data)
      ElMessage.success('生产/采购SKU 已创建')
    }
    procurementDialogVisible.value = false
    await Promise.all([loadProcurementSkus(), loadSkuSuggestions()])
  } catch (e: any) {
    ElMessage.error(e?.response?.data?.message || e?.message || '操作失败')
  } finally {
    procurementSaving.value = false
  }
}

const toggleRpActive = async (rp: RecommendedProduct) => {
  if (!props.ingredient?.id) return
  try {
    await ingredientApi.updateRecommendedProduct(props.ingredient.id, rp.id, {
      isActive: !rp.isActive,
    })
    ElMessage.success(rp.isActive ? '已停用' : '已启用')
    await loadRecommendedProducts()
  } catch (e: any) {
    ElMessage.error('操作失败')
  }
}

const toggleProcurementSkuActive = async (sku: ProcurementSku) => {
  if (!props.ingredient?.id) return
  try {
    await ingredientApi.updateProcurementSku(props.ingredient.id, sku.id, {
      isActive: !sku.isActive,
    })
    ElMessage.success(sku.isActive ? '已停用' : '已启用')
    await loadProcurementSkus()
  } catch (e: any) {
    ElMessage.error('操作失败')
  }
}

const deleteRp = async (id: string) => {
  if (!props.ingredient?.id) return
  try {
    await ingredientApi.deleteRecommendedProduct(props.ingredient.id, id)
    ElMessage.success('DIY制作单推荐商品已删除')
    await loadRecommendedProducts()
  } catch (e: any) {
    ElMessage.error('删除失败')
  }
}

const deleteProcurementSku = async (id: string) => {
  if (!props.ingredient?.id) return
  try {
    await ingredientApi.deleteProcurementSku(props.ingredient.id, id)
    ElMessage.success('已删除')
    await loadProcurementSkus()
  } catch (e: any) {
    ElMessage.error('删除失败')
  }
}

// Lifecycle
onMounted(() => {
  loadTags()
  loadIngredients() // ✅ 确保组件加载时获取原料列表
  loadSkuSuggestions()
  loadPurchaseChannelOptions()
  loadPurchaseUnitDict()
  loadIngredientSkuLists() // FOOD 编辑态才加载 DIY制作单推荐商品和生产/采购SKU
  void loadWorkbenchContext()
})

// 表单验证规则
const formRules: FormRules = {
  name: [
    { required: true, message: '请输入原料名称', trigger: 'blur' },
    { min: 2, max: 50, message: '长度在 2 到 50 个字符', trigger: 'blur' },
  ],
  type: [{ required: true, message: '请选择原料类型', trigger: 'change' }],
  baseUnit: [{ required: true, message: '请选择基准单位', trigger: 'change' }],
  weightG: [
    {
      type: 'number',
      min: 0.1,
      message: '单个重量必须大于0',
      trigger: 'blur',
      validator: (rule, value, callback) => {
        // ✅ 方案A: 只有包材类型的PCS才强制要求weightG
        if (
          formData.type === IngredientType.PACKAGING &&
          formData.baseUnit === BaseUnit.PCS &&
          (value === null || value === undefined)
        ) {
          callback(new Error('包材(PCS类型)必须填写单个重量'))
        } else if (value !== null && value !== undefined && value < 0.1) {
          callback(new Error('单个重量必须大于0'))
        } else {
          callback()
        }
      },
    },
  ],
  safetyStock: [
    {
      trigger: ['blur', 'change'],
      validator: (_rule, value, callback) => {
        if (!requiresSafetyStock.value) {
          callback()
          return
        }
        if (value === null || value === undefined || value === '') {
          callback(new Error('需要入库的原料必须填写安全库存（可填 0）'))
          return
        }
        if (Number(value) < 0) {
          callback(new Error('安全库存不能小于 0'))
          return
        }
        callback()
      },
    },
  ],
}

/**
 * 组装提交给后端的载荷。
 *
 * 必须只挑「后端 DTO 认可 + 本表单可编辑」的字段：
 * formData 会被 props.ingredient（原料详情接口）整体 Object.assign 进来，
 * 里面带着 nutritionFoodMappings（约 180KB）等只读字段；若直接 {...formData} 提交，
 * 请求体会到 260KB+，超过服务端 100KB 的 JSON 请求体上限，
 * 保存固定返回 413（Payload Too Large），表现为「点保存必报错、CFCT 分类改不动」。
 *
 * 营养档案（nutritionProfile）在本表单是只读的（由「原料列表 → 营养数据」入口单独维护）：
 * - 编辑已有原料时不回传，避免把 90KB+ 的只读数据塞进请求（后端会保留原值）；
 * - 新建 / 复制新增时带上，保证「复制新增」仍能继承源原料的营养档案。
 */
function buildSubmitPayload(): IngredientForm {
  const payload: IngredientForm = {
    id: formData.id,
    name: formData.name,
    type: formData.type,

    brand: formData.brand,
    productModel: formData.productModel,
    purchaseChannel: formData.purchaseChannel,
    diyEnabled: formData.diyEnabled,
    procurementEnabled: formData.procurementEnabled,
    inventoryTracked: formData.inventoryTracked !== false,
    procurementStrategy: formData.procurementStrategy,
    notes: formData.notes,
    baseUnit: formData.baseUnit,
    baseUnitDisplayName: formData.baseUnitDisplayName,
    weightG: formData.weightG,
    maxCapacityG: formData.maxCapacityG,
    properties: formData.properties,
    tagIds: formData.tagIds,
    purchaseUnit: formData.purchaseUnit,
    purchaseToBaseRatio: formData.purchaseToBaseRatio,
    currentPricePerPurchaseUnit: formData.currentPricePerPurchaseUnit,
    safetyStock:
      formData.inventoryTracked === false
        ? null
        : formData.safetyStock !== undefined
          ? formData.safetyStock
          : null,
  }

  if (formData.type === IngredientType.SUPPLEMENT) {
    payload.supplementRetailEnabled = Boolean(formData.supplementRetailEnabled)
    payload.physicalForm = formData.physicalForm || null
    payload.isOilBased = Boolean(formData.isOilBased)
    payload.shelfLifeMonths = formData.shelfLifeMonths ?? null
    payload.openedShelfLifeDays = formData.openedShelfLifeDays ?? null
    payload.storageCondition = formData.storageCondition?.trim() || null
  }

  if (formData.id && formData.type !== IngredientType.PACKAGING && allergensDirty.value) {
    payload.allergenTagIds = [...selectedAllergenTagIds.value]
    payload.allergensDirty = true
  }

  if (!formData.id) {
    payload.nutritionProfile = formData.nutritionProfile ?? null
  }

  // 食材的成本与换算不归表单管（2026-11-07）：
  // 下发 0/1 会把已有成本抹平，也会被后端以「不能把价格改成 0」拒掉。
  // 不下发 → 后端按「没填就保留原值」处理。
  if (formData.type === IngredientType.FOOD) {
    delete payload.currentPricePerPurchaseUnit
    delete payload.purchaseToBaseRatio
  }

  return payload
}

const handleSubmit = async () => {
  if (!formRef.value) return

  try {
    // 基础验证
    await formRef.value.validate()

    // 安全库存统一校验：开启采购/生产（或补剂商城在售）且需要入库时必填，允许填 0
    if (requiresSafetyStock.value) {
      if (
        formData.safetyStock === null ||
        formData.safetyStock === undefined ||
        !Number.isFinite(Number(formData.safetyStock))
      ) {
        throw new Error('需要入库的原料必须填写安全库存（可填 0）')
      }
      if (Number(formData.safetyStock) < 0) {
        throw new Error('安全库存不能小于 0')
      }
    }

    // 标签信息（合规）验证：包材不参与
    if (formData.type !== IngredientType.PACKAGING) {
      if (!formData.properties.label_category) {
        throw new Error('请选择标签类型（饲料原料 / 饲料添加剂）')
      }
      const labelNames = formData.properties.label_names
      if (!Array.isArray(labelNames) || labelNames.length === 0) {
        throw new Error('请填写标签名称')
      }
    }

    // 类型特定属性验证
    if (formData.type === IngredientType.FOOD) {
      // 食材验证
      if (!foodProperties.cfct_class) {
        throw new Error('请选择CFCT分类')
      }
      if (!isEdibleYieldPercentInRange(edibleYieldPercent.value)) {
        throw new Error('可食部比率必须按百分比填写，范围 10% 到 100%')
      }
      if (
        formData.baseUnit === BaseUnit.ML &&
        (!foodProperties.density_g_per_ml ||
          foodProperties.density_g_per_ml <= 0)
      ) {
        throw new Error('ML类型必须输入密度且必须大于0')
      }
    } else if (formData.type === IngredientType.SUPPLEMENT) {
      if (formData.supplementRetailEnabled) {
        if (!formData.physicalForm) {
          throw new Error('开启补剂商城上架必须选择物理形态')
        }
        if (formData.physicalForm === 'LIQUID') {
          throw new Error('液体形态暂不支持补剂商城分装上架')
        }
        if (!formData.shelfLifeMonths || Number(formData.shelfLifeMonths) <= 0) {
          throw new Error('开启补剂商城上架必须填写原厂保质期（月）')
        }
        if (!formData.storageCondition?.trim()) {
          throw new Error('开启补剂商城上架必须填写储存条件')
        }
      }
      if (formData.procurementEnabled || formData.supplementRetailEnabled) {
        if (!getSingleLayerPurchaseUnit()) {
          throw new Error('请填写采购单位')
        }
        if (
          !formData.purchaseToBaseRatio ||
          formData.purchaseToBaseRatio <= 0
        ) {
          throw new Error('请填写有效的换算倍数')
        }
        if (
          formData.currentPricePerPurchaseUnit === undefined ||
          formData.currentPricePerPurchaseUnit === null ||
          formData.currentPricePerPurchaseUnit < 0
        ) {
          throw new Error('请填写当前采购价')
        }
        if (formData.supplementRetailEnabled && Number(formData.currentPricePerPurchaseUnit) <= 0) {
          throw new Error('开启补剂商城上架时，当前采购价必须大于 0')
        }
      }
    } else if (formData.type === IngredientType.PACKAGING) {
      // 包材验证
      if (
        packagingProperties.is_consumable === null ||
        packagingProperties.is_consumable === undefined
      ) {
        throw new Error('请选择消耗品类型')
      }
      if (
        packagingProperties.is_consumable &&
        (!formData.weightG || formData.weightG <= 0)
      ) {
        throw new Error('消耗型包材必须填写单个重量')
      }
      if (!getSingleLayerPurchaseUnit()) {
        throw new Error('请填写采购单位')
      }
      if (!formData.purchaseToBaseRatio || formData.purchaseToBaseRatio <= 0) {
        throw new Error('请填写有效的换算倍数')
      }
      if (
        formData.currentPricePerPurchaseUnit === undefined ||
        formData.currentPricePerPurchaseUnit === null ||
        formData.currentPricePerPurchaseUnit < 0
      ) {
        throw new Error('请填写当前采购价')
      }
    }

    sanitizeTypeSpecificPayload()

    // 2026-11-06：生效价并入当前价，不再单独提交
    if (formData.type !== IngredientType.FOOD) {
      formData.purchaseUnit = getSingleLayerPurchaseUnit()
    }

    syncProperties()
    submitting.value = true
    const payload = buildSubmitPayload()
    emit('submit', payload)
  } catch (error: any) {
    // Validation failed
    const message = error?.message || '表单验证失败'
    ElMessage.error(message)
  } finally {
    submitting.value = false
  }
}

const handleCancel = () => {
  emit('cancel')
}
</script>

<style scoped>
.section-title {
  font-size: 16px;
  font-weight: 500;
  color: #303133;
  margin: 24px 0 16px 0;
  padding-bottom: 8px;
  border-bottom: 1px solid #dcdfe6;
}

.section-title-with-tag {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.copy-source-alert {
  margin-bottom: 16px;
}

.structure-alert {
  margin-bottom: 20px;
}

.sku-guide-card {
  padding: 14px 16px;
  margin-bottom: 16px;
  background: #f5f7fa;
  border: 1px solid #e4e7ed;
  border-radius: 10px;
}

.sku-guide-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 6px;
}

.sku-guide-desc {
  font-size: 13px;
  line-height: 1.6;
  color: #606266;
}

.missing-sku-alert {
  margin-bottom: 20px;
}

.stock-policy-alert {
  margin-bottom: 16px;
}

.unit-label {
  margin-left: 8px;
  color: #606266;
  font-size: 14px;
}

.hint-text {
  margin-left: 8px;
  color: #909399;
  font-size: 12px;
  display: block;
  margin-top: 4px;
  line-height: 1.5;
}

.cost-display {
  font-size: 16px;
  font-weight: 500;
  color: #409eff;
}

.pricing-group-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.pricing-group-mode {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.pricing-group-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pricing-group-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.pricing-group-preview {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.pricing-group-option {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.pricing-group-meta {
  color: #909399;
  font-size: 12px;
}

/* 相似原料提示样式 */
.similar-ingredients-warning {
  margin-top: 8px;
}

.similar-tag {
  cursor: pointer;
  transition: all 0.2s;
}

.similar-tag:hover {
  transform: translateY(-1px);
  box-shadow: 0 2px 4px rgba(230, 162, 60, 0.3);
}

/* 相似单位提示样式 */
.similar-units-warning {
  margin-top: 8px;
}

.similar-unit-tag {
  cursor: pointer;
  transition: all 0.2s;
}

.similar-unit-tag:hover {
  transform: translateY(-1px);
  box-shadow: 0 2px 4px rgba(64, 158, 255, 0.3);
}

/* 营养成分表格编辑器样式 */
.nutrient-editor {
  width: 100%;
}

.nutrient-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  background-color: #f5f7fa;
  border-radius: 8px;
  margin-bottom: 12px;
}

.nutrient-row-enhanced {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.nutrient-row-enhanced .el-autocomplete {
  flex: 0 0 auto;
}

.concentration-display {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  background-color: #e4e7ed;
  border-radius: 4px;
  min-width: 100px;
}

.concentration-label {
  font-size: 12px;
  color: #606266;
}

.concentration-value {
  font-size: 13px;
  font-weight: 600;
  color: #409eff;
  font-family: 'Courier New', monospace;
}

/* 标签选择器样式 */
.tag-selector-wrapper {
  width: 100%;
}

.tag-selector-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 12px;
  background-color: #f5f7fa;
  border-radius: 6px;
}

.selected-count {
  font-size: 14px;
  color: #606266;
  font-weight: 500;
}

.tag-list {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  max-height: 120px;
  overflow-y: auto;
  padding: 8px;
  background-color: #f5f7fa;
  border-radius: 8px;
}

.tag-item {
  flex-shrink: 0;
  padding: 8px 16px;
  font-size: 14px;
}

.empty-tags-state {
  padding: 40px 20px;
  text-align: center;
}

/* 旧样式保留（兼容） */
.tag-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.tag-description {
  color: #909399;
  font-size: 12px;
}

.form-item-helper {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: #909399;
}

.capability-section {
  margin-top: 16px;
  padding: 16px 16px 4px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fafcff;
}

.capability-fields {
  padding-left: 8px;
}

.supplement-image-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.supplement-image-preview-card {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
  padding: 12px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fff;
}

.supplement-image-preview {
  width: 120px;
  height: 120px;
  border-radius: 8px;
  overflow: hidden;
  flex-shrink: 0;
  border: 1px solid #ebeef5;
  background: #f5f7fa;
}

.supplement-image-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.supplement-image-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 12px;
  border: 1px dashed #dcdfe6;
  border-radius: 8px;
  background: #fff;
}

.supplement-image-empty-copy {
  flex: 1;
  min-width: 240px;
  font-size: 13px;
  line-height: 1.6;
  color: #606266;
}

.rp-image-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
}

.rp-image-preview-card {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
  padding: 12px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fff;
}

.rp-image-preview {
  width: 120px;
  height: 120px;
  border-radius: 8px;
  overflow: hidden;
  flex-shrink: 0;
  border: 1px solid #ebeef5;
  background: #f5f7fa;
}

.rp-image-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rp-image-empty {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 12px;
  border: 1px dashed #dcdfe6;
  border-radius: 8px;
  background: #fff;
}

.rp-image-empty-copy {
  flex: 1;
  min-width: 240px;
  font-size: 13px;
  line-height: 1.6;
  color: #606266;
}

/* 推荐产品样式 */
.recommended-products-section {
  width: 100%;
}

.rp-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.rp-empty {
  padding: 24px;
  text-align: center;
  color: #909399;
  font-size: 14px;
  background-color: #f5f7fa;
  border-radius: 8px;
}

.rp-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rp-card {
  padding: 12px 16px;
  background-color: #f5f7fa;
  border-radius: 8px;
  border: 1px solid #e4e7ed;
}

.rp-card-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.rp-card-origin {
  margin-top: 6px;
  font-size: 12px;
  color: #8a6b33;
}

.rp-card-info {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.rp-name {
  font-weight: 500;
  font-size: 14px;
  color: #303133;
}

.rp-card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.sku-dialog-alert {
  margin-bottom: 16px;
}

.form-tip {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: #909399;
}

.rp-card-detail {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 8px;
  font-size: 13px;
  color: #606266;
}

.price-history-docs {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 12px;
  color: #606266;
}

.price-basis-card {
  margin-bottom: 18px;
  padding: 14px 16px;
  border: 1px solid #e4e7ed;
  border-radius: 8px;
  background: #fafaf9;
}

.price-basis-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.price-basis-hint {
  font-size: 12px;
  color: #909399;
}

.price-basis-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.price-basis-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.price-basis-item .label {
  font-size: 12px;
  color: #909399;
}

.price-basis-item .value {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.price-basis-item .unit {
  font-size: 12px;
  color: #909399;
}
</style>
