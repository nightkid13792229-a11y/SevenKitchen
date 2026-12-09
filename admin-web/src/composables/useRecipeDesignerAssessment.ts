/**
 * 营养评估（2026-10-16 批次 5.3 改成**后端算**）
 *
 * ## 改了什么
 *
 * 此前这里调的是后台自己那份**评估引擎副本**（1779 行），
 * 与后端权威实现逐字重复。现在改成把**当前编辑内容**发给后端算。
 *
 * ## ⚠️ 这次正面解决了一个矛盾
 *
 * 原来的注释写着：本地计算是为了
 * 「避免每次编辑都请求服务器评估（**小程序端卡顿根因之一**）」。
 *
 * 也就是说：**每秒都请求后端确实会卡**。所以这次不是简单换掉，而是：
 *   · **防抖 400ms** —— 连续敲键盘时只在停下来之后请求一次；
 *   · **保留上一次结果** —— 请求进行中不把面板清空，
 *     否则每敲一个字右侧就闪一下、滚动位置还会被顶回顶部
 *     （这个坑原来就有，注释里写着）；
 *   · **失败也不清空** —— 网络抖一下不该让面板变成"评估引擎准备中"。
 *
 * 这样既满足"计算在后端"，又不会把卡顿带回来。
 */
import { ref, shallowRef } from 'vue'
import type { AssessmentNutrientContributor, DesignRecipeAssessmentResult } from '@/utils/recipeDesigner/assessmentTypes'
import type { NutritionProfile } from '@/utils/recipeDesigner/nutritionProfileTypes'
import { recipeDesignerApi } from '@/api/recipeDesigner'
import type {
  AssessmentTarget,
  DesignerItem,
  DraftAssessmentInputs,
  FediafDogScenario
} from '@/types/recipeDesigner'
import {
  itemIngredientName,
  itemIngredientType
} from '@/utils/recipeDesigner/itemIdentity'

export interface LocalAssessmentEngineItem {
  id: string
  name: string
  ingredientType?: string | null
  weightG: number
  nutritionProfile: NutritionProfile | null
}

/**
 * 按草稿缓存评估输入（服务端归一化后的营养档案），避免重复请求。
 *
 * ⚠️ **不再缓存 targets** —— 目标值现在由后端按 scenario 自己取，
 * 客户端不需要（也就不会缓存一份可能过期的）。
 */
const inputsCache = new Map<string, DraftAssessmentInputs>()
/**
 * 按草稿维护「只增不删」的营养档案映射（按 nutritionFoodId|ingredientId 与 nutritionFoodId 索引）。
 *
 * 2026-12-09 撤销/重做重构：删除原料落盘后再撤销恢复、或停用原料重新启用时，
 * 服务端行 id 可能变化或不在上一次 refreshInputs 的 items 里；保留这份按营养档案本身
 * 索引的增量缓存，撤销后可零等待算出评估，不再闪成「缺数据」。
 */
const profileByFoodKeyCache = new Map<
  string,
  Map<string, NutritionProfile | null>
>()

function mergeProfilesIntoFoodKeyCache(
  draftId: string,
  inputs: DraftAssessmentInputs
): void {
  let map = profileByFoodKeyCache.get(draftId)
  if (!map) {
    map = new Map<string, NutritionProfile | null>()
    profileByFoodKeyCache.set(draftId, map)
  }
  const byKey = inputs.profilesByKey
  if (byKey && typeof byKey === 'object') {
    for (const [key, value] of Object.entries(byKey)) {
      if (value) {
        map.set(key, value as NutritionProfile)
      }
    }
  }
  for (const inputItem of inputs.items ?? []) {
    const profile = (inputItem.nutritionProfile as NutritionProfile | null) ?? null
    if (!profile) continue
    const foodId = String(inputItem.nutritionFoodId ?? '').trim()
    if (!foodId) continue
    const ingId = String(inputItem.ingredientId ?? '').trim()
    map.set(`${foodId}|${ingId}`, profile)
    if (!map.has(foodId)) {
      map.set(foodId, profile)
    }
  }
}

/** 防抖定时器：连续编辑时只在停下来之后请求一次 */
const DEBOUNCE_MS = 400

/**
 * 缓存的评估输入是否仍然对得上当前草稿。
 *
 * 为什么必须有这道校验：「复制其他阶段原料」「切换阶段」等服务端动作会把目标草稿
 * 的原料记录整批删掉再重建，原料 id 全部换新；而缓存里的营养档案是按原料 id 索引的。
 * 只要校验缺失，缓存命中后评估引擎就会拿新原料 id 去旧档案里查，一条都对不上，
 * 于是「关键比例仪表」全是「—」、「营养评估」整片「缺数据」——而配方明细看起来完全正常。
 * 所以：情境（决定标准表）不同、或计入评估的原料集合和缓存不一致时，一律重新拉取。
 */
function isCachedInputsUsable(
  cached: DraftAssessmentInputs | undefined,
  scenario: FediafDogScenario,
  items?: DesignerItem[]
): cached is DraftAssessmentInputs {
  if (!cached) return false
  if (cached.scenario !== scenario) return false
  if (!items) return true

  const cachedFoodById = new Map(
    cached.items.map((item) => [item.id, item.nutritionFoodId])
  )
  const currentIncluded = items.filter(
    (item) => item.includeInAssessment !== false
  )

  if (currentIncluded.length !== cachedFoodById.size) return false
  return currentIncluded.every((item) => {
    if (!cachedFoodById.has(item.id)) return false
    const cachedFoodId = cachedFoodById.get(item.id)
    if (cachedFoodId && item.nutritionFoodId && cachedFoodId !== item.nutritionFoodId) {
      return false
    }
    return true
  })
}

export function useRecipeDesignerAssessment() {
  const loadingInputs = shallowRef(false)
  const inputsError = shallowRef<string | null>(null)

  /**
   * 进入编辑器时加载评估输入。
   * 传入 items（当前草稿的原料）后，缓存会先和原料 id 比对：
   * 对得上才复用，对不上（例如刚做过跨阶段复制）就重新拉取，避免面板整片缺数据。
   */
  async function loadInputs(
    draftId: string,
    scenario: FediafDogScenario,
    items?: DesignerItem[]
  ): Promise<void> {
    const cached = inputsCache.get(draftId)
    if (isCachedInputsUsable(cached, scenario, items)) {
      return
    }
    loadingInputs.value = true
    inputsError.value = null
    try {
      const inputs = await recipeDesignerApi.getAssessmentInputs(draftId)
      inputsCache.set(draftId, inputs)
      mergeProfilesIntoFoodKeyCache(draftId, inputs)
    } catch (error: any) {
      inputsError.value = error?.message || '评估数据加载失败'
    } finally {
      loadingInputs.value = false
    }
  }

  /**
   * 添加/删除原料后刷新（新原料的档案在服务端归一化）。
   *
   * 注意：这里必须「先取新数据、拿到后再替换缓存」，不能先清空缓存再请求。
   * 清空会让 compute() 在请求返回前拿不到目标值而返回 null，
   * 右侧营养评估面板会整块塌成「评估引擎准备中…」，
   * 滚动位置随之被顶回顶部——用户刚点完「智能添加」就被弹回列表最上面。
   * 刷新失败时同样保留上一次可用的输入，避免面板变空白。
   */
  async function refreshInputs(draftId: string): Promise<void> {
    loadingInputs.value = true
    inputsError.value = null
    try {
      const inputs = await recipeDesignerApi.getAssessmentInputs(draftId)
      inputsCache.set(draftId, inputs)
      mergeProfilesIntoFoodKeyCache(draftId, inputs)
    } catch (error: any) {
      inputsError.value = error?.message || '评估数据加载失败'
    } finally {
      loadingInputs.value = false
    }
  }

  function clearInputs(draftId: string) {
    inputsCache.delete(draftId)
    profileByFoodKeyCache.delete(draftId)
  }

  function buildEngineItems(draftId: string, items: DesignerItem[]): LocalAssessmentEngineItem[] {
    const cached = inputsCache.get(draftId)
    const foodKeyMap = profileByFoodKeyCache.get(draftId)
    const cachedItemById = new Map<
      string,
      { nutritionFoodId?: string; nutritionProfile: NutritionProfile | null }
    >()
    if (cached) {
      for (const inputItem of cached.items) {
        cachedItemById.set(inputItem.id, {
          nutritionFoodId: inputItem.nutritionFoodId,
          nutritionProfile:
            (inputItem.nutritionProfile as NutritionProfile | null) ?? null
        })
      }
    }
    return items
      .filter((item) => item.includeInAssessment !== false)
      .map((item) => {
        const foodId = String(item.nutritionFoodId ?? '').trim()
        const ingId = String(item.ingredientId ?? item.ingredient?.id ?? '').trim()
        // 优先按当前 nutritionFoodId 查增量缓存：原地切换生/熟档案后点「撤销」时
        // item.id 不变但 nutritionFoodId 变了，绝不能命中被覆盖的旧 itemId 缓存。
        const fromFoodKey =
          foodId && foodKeyMap
            ? foodKeyMap.get(`${foodId}|${ingId}`) ?? foodKeyMap.get(foodId) ?? null
            : null
        const cachedEntry = cachedItemById.get(item.id)
        const fromItemId =
          cachedEntry &&
          (!cachedEntry.nutritionFoodId ||
            !foodId ||
            cachedEntry.nutritionFoodId === foodId)
            ? cachedEntry.nutritionProfile
            : null
        const resolvedProfile = fromFoodKey ?? fromItemId ?? null
        return {
          id: item.clientKey || item.id,
          name:
            itemIngredientName(item) ||
            item.name ||
            item.nutritionFoodName ||
            item.nutritionFood?.displayNameZh ||
            item.nutritionFood?.name ||
            item.nutritionProfileDisplayName ||
            '',
          ingredientType: itemIngredientType(item),
          weightG: Number(item.weightG ?? 0),
          nutritionProfile: resolvedProfile
        }
      })
  }

  /**
   * 最近一次成功的评估结果。
   *
   * ⚠️ 用 `ref` 而不是 `computed` —— 结果是异步来的，
   * 而且**请求进行中要保留上一次的值**（见文件头：清空会让面板闪、
   * 还会把滚动位置顶回顶部）。
   */
  const assessment = ref<DesignRecipeAssessmentResult | null>(null)
  const assessing = ref(false)
  const assessError = ref<string | null>(null)

  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * 请求序号：只认最后一次。
   *
   * 防抖之后仍可能有两个请求在飞（先发的慢、后发的快），
   * 不做这个校验就会**用旧结果覆盖新结果** —— 用户改完了，
   * 面板上却是改之前那几个数字，而且不会自己恢复。
   */
  let requestSeq = 0

  /**
   * 触发一次评估（防抖）。
   *
   * 连续编辑时只在停下来 400ms 后请求一次 —— 这是"计算交给后端"
   * 与"编辑时不卡"之间的平衡点。
   */
  function schedule(
    scenario: FediafDogScenario,
    draftId: string,
    items: DesignerItem[]
  ): void {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      void runAssess(scenario, draftId, items)
    }, DEBOUNCE_MS)
  }

  /** 立即评估一次（不等防抖）—— 进出编辑器、刷新输入后用 */
  async function compute(
    scenario: FediafDogScenario,
    draftId: string,
    items: DesignerItem[]
  ): Promise<void> {
    if (debounceTimer) clearTimeout(debounceTimer)
    await runAssess(scenario, draftId, items)
  }

  /**
   * 这一次「补档案」是否已经试过。
   *
   * 撤销删除后原料会拿到**新的服务器 id**（删除 + 重建），按 id 索引的营养档案
   * 一时间对不上；不补就会把「没有档案」的原料发去评估，面板整片变成
   * 缺数据/空值（2026-10-27 实测：撤销后 1–2 秒内的评估结果就是这样）。
   * 只补一次，避免 refreshInputs 触发 loading 监听 → 再评估 → 再补的循环。
   */
  let profileRefreshAttempted = false

  async function runAssess(
    scenario: FediafDogScenario,
    draftId: string,
    items: DesignerItem[]
  ): Promise<void> {
    let engineItems = buildEngineItems(draftId, items).filter(
      (item) => item.weightG > 0
    )

    /**
     * 没有有效原料时不请求 —— 后端也会拒（"配方里还没有原料"），
     * 这里先拦一道省一次往返。结果置空让面板显示"还没有原料"。
     */
    if (engineItems.length === 0) {
      assessment.value = null
      assessError.value = null
      profileRefreshAttempted = false
      return
    }

    /**
     * 档案不齐（刚撤销/新增，服务端还没把新 id 的档案给回来）：
     * 先补一次档案再算，**绝不拿半份档案去评估** —— 那会把面板刷成一片
     * 「缺数据」，用户以为配方算不出来了。
     */
    if (engineItems.some((item) => !item.nutritionProfile)) {
      if (!profileRefreshAttempted) {
        profileRefreshAttempted = true
        await refreshInputs(draftId)
        engineItems = buildEngineItems(draftId, items).filter(
          (item) => item.weightG > 0
        )
      }
      if (engineItems.some((item) => !item.nutritionProfile)) {
        // 还是缺：保留上一次的结果，等下一次编辑或档案回来再算
        assessError.value = '营养档案还在更新，稍后会自动重算'
        return
      }
    }
    profileRefreshAttempted = false

    const seq = ++requestSeq
    assessing.value = true
    assessError.value = null
    try {
      const result = await recipeDesignerApi.assessItems({
        scenario: String(scenario),
        draftId,
        items: engineItems
      })
      // 只认最后一次：慢响应回来晚了就丢掉，别覆盖新结果
      if (seq !== requestSeq) return
      assessment.value = result as unknown as DesignRecipeAssessmentResult
    } catch (error: any) {
      if (seq !== requestSeq) return
      /**
       * ⚠️ **失败不清空上一次结果** —— 网络抖一下不该让整个面板
       * 变成"评估引擎准备中"。只在确实还没有任何结果时才显示错误。
       */
      assessError.value = error?.message || '营养评估失败'
    } finally {
      if (seq === requestSeq) assessing.value = false
    }
  }

  /**
   * 点开单个营养素时才取贡献明细（2026-10-22）。
   * 列表响应不再携带全部 contributors，避免每次编辑传输数百 KB。
   */
  async function loadContributors(
    scenario: FediafDogScenario,
    draftId: string,
    items: DesignerItem[],
    nutrientKey: string
  ): Promise<AssessmentNutrientContributor[]> {
    const engineItems = buildEngineItems(draftId, items).filter(
      (item) => item.weightG > 0
    )
    if (engineItems.length === 0) return []
    const result = await recipeDesignerApi.assessContributors({
      scenario: String(scenario),
      nutrientKey,
      items: engineItems
    })
    return (result.contributors ?? []) as unknown as AssessmentNutrientContributor[]
  }

  /** 离开编辑器时清掉待执行的防抖任务（免得对着已销毁的组件写状态） */
  function dispose(): void {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = null
    requestSeq += 1
  }

  return {
    loadingInputs,
    inputsError,
    loadInputs,
    refreshInputs,
    clearInputs,
    assessment,
    assessing,
    assessError,
    schedule,
    compute,
    loadContributors,
    dispose
  }
}
