/**
 * 食谱 Agent 的工具表（2026-10-31 重建；2026-11-11 移除旧知识库检索/引用工具；
 * 2026-11-12 接入知识库 v3 的 catalog / find / read；
 * 2026-11-19 增加 read_design_context，首轮强制调用；
 * 2026-11-24 增加 read_nutrition_profile 与 preview_assessment；
 * 2026-11-30 增加 read_dog_recipe_history（跨订单看这只狗吃过什么）。
 *
 * 原则：工具的数量和返回体积，就是模型的"操作规程"。
 * 所以不加"你必须先…"的说明，而是让工具本身只回这一步需要的东西。
 */
import type { DeepSeekToolDefinition } from '../deepseek-tools-chat';
import type { DraftLaunchReadiness } from '../../../domain/recipe-designer/launch-readiness';
import type {
  FediafAssessmentTarget,
  FediafDogScenarioCode,
} from '../../../domain/recipe-designer/types';
import { KnowledgeGatewayService } from '../../knowledge-v3/knowledge-gateway.service';
import {
  KNOWLEDGE_TOOL_DEFINITIONS,
  executeKnowledgeTool,
} from '../../knowledge-v3/knowledge-v3.tools';
import { RecipeDraftPort, type MacroPreviewSummary } from './draft-port';
import { RecipeCatalogPort, type SeriesShelfContext } from './catalog-port';
import { summarizeKnowledgeOutcome } from './knowledge-tool-bridge';
import { summarizeDesignContext } from './design-context';
import {
  buildCompactAssessmentBaselineSummary,
  buildPlanTargetOverrides,
} from './plan-target-overrides';
import { validatePlanConstraintsAgainstFediaf } from './plan-safety-validator';
import {
  AcademicWebSearchService,
  type AcademicReadResult,
} from './academic-web-search.service';
import { assertVerifiedAcademicUrls } from './citation-audit';
import {
  normalizeAskArgs,
  type AgentAskPayload,
} from './ask-questions';
import {
  PROPOSE_PLAN_TOOL,
  PROPOSE_SELECTION_TOOL,
  REVISE_PLAN_TOOL,
  REOPEN_SELECTION_TOOL,
  assertNoGenericNrcOverride,
  canonicalNutrientKey,
  normalizePlan,
  normalizeSelection,
  summarizePlan,
  summarizeSelection,
} from './propose-plan';
import {
  PROPOSE_SUPPLEMENT_TOOL,
  normalizeSupplementProposal,
} from './propose-supplement';
import {
  PROPOSE_CATALOG_STARTER_TOOL,
  RECORD_WORKING_TARGETS_TOOL,
  normalizeCatalogStarterInput,
  normalizeWorkingTargetsInput,
  summarizeCatalogStarter,
} from './catalog-starter';
import { matchSelectionToLibrary } from './selection-match';
import {
  analyzeHistoryOverlap,
  clampDogHistoryLimit,
  DEFAULT_DOG_HISTORY_LIMIT,
  summarizeDogRecipeHistory,
  type HistoryOverlapReport,
} from './dog-history';
import type {
  AgentNutritionPlan,
  AgentPlanConstraint,
} from './propose-plan';
import {
  AgentToolError,
  fail,
  ok,
  type RecipeEditOp,
  type RecipeSupplementTargetInput,
  type ToolOutcome,
} from './agent-types';

const NO_ARGS = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
} as const;

/** 产品线（CATALOG）的展示文案：名称、卖点、描述。封面标题已下线。 */
const WRITE_COPY_TOOL: DeepSeekToolDefinition = {
  type: 'function',
  function: {
    name: 'write_copy',
    description: '写名称、卖点和描述。配方定了再写。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 200 },
        sellingPoint: { type: 'string', maxLength: 200 },
        description: { type: 'string', maxLength: 4000 },
      },
      minProperties: 1,
      required: [],
      additionalProperties: false,
    },
  },
};

/** 订单定制（ORDER）的展示文案：不写卖点。 */
export const WRITE_COPY_ORDER_TOOL: DeepSeekToolDefinition = {
  type: 'function',
  function: {
    name: 'write_copy',
    description:
      '写名称和描述。配方定了再写；订单设计不写一句话卖点。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 200 },
        description: { type: 'string', maxLength: 4000 },
      },
      minProperties: 1,
      required: [],
      additionalProperties: false,
    },
  },
};

export const AGENT_TOOLS: DeepSeekToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'read_design_context',
      description:
        '读本单设计上下文：设计路径（产品线/订单定制）、订单问卷、狗狗档案、全部就诊/体检/过敏/体重记录与附件。每次开始设计前先读。只读当前草稿绑定的订单与狗狗，不接受 dogId/orderId 参数。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'match_food_name',
      description:
        '只在选材阶段用于把已选食材对上库。传入你根据知识判断的同物异名/标准名（如 鲭鱼、青花鱼、马铃薯、土豆），返回库内候选；只按名称/类别判断，不要用营养值改食材，也不要用它挑新食材。',
      parameters: {
        type: 'object',
        properties: {
          names: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: { type: 'string' },
          },
        },
        required: ['names'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_draft',
      description:
        '读当前草稿：名称、阶段、现有原料与克数、上次评估是否最新、上次评估的缺口与过敏/忌口提示；若草稿已有原料，同时返回与设计界面「宏量构成」面板完全同口径的实时只读指标 panelMetrics（每公斤配方热量密度、每公斤干物质热量密度、有效总重、总热量、宏量占比与关键比值）。第一步先读；即使新建草稿也要读，用来确认是否为空。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_taxonomy',
      description:
        '查看产品线的需求分类（只读）。产品线按 4 个分类维度划分：主蛋白、健康需求、场景、季节。' +
        '第一步**不带参数**调用，拿到这 4 个分类各自多少节点、挂了多少道；' +
        '再给 kind 看该分类下的节点；再给 nodeId 看该节点下的食谱（含主蛋白、主碳水与核心食材摘要，最多 20 条），用于货架差异化查重。' +
        '不要把「需求分类」当成「健康需求」一个维度 —— 健康需求只是其中之一。',
      parameters: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            description: '分类代码，如 HEALTH_NEED / MAIN_PROTEIN / SCENARIO',
          },
          nodeId: {
            type: 'string',
            description: '分类节点 id，来自上一层返回',
          },
          node: {
            type: 'string',
            description:
              '也可以直接给节点名或路径（如「肾脏泌尿 / 尿石症」）；命中多条会返回候选让你挑',
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_catalog_gap_analysis',
      description:
        '仅产品线通用食谱使用：扫描全产品线当前启用的 4 个需求分类维度（主蛋白、健康需求、场景、季节）的货架覆盖率、未上架空白叶子节点（含业务定义 definition 与在研草稿防撞数 draftCount）以及空白交叉组合，辅助空白系列立项选品，避开「主蛋白 × 功能定位」冲突。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_series_taxonomy',
      description:
        '仅产品线通用食谱在常规立项阶段（场景 1A/1B）可用：自动将已确认的 4 维度需求分类叶子节点挂接到当前产品线系列。仅在用户已明确方向或通过 ask 确认后调用，严禁用于绕过跨生命阶段安全门禁。',
      parameters: {
        type: 'object',
        properties: {
          nodeIds: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description:
              '要挂接到本系列的叶子需求分类节点 ID 列表（每个维度最多 1 个叶子节点，覆盖式生效）',
          },
          reason: {
            type: 'string',
            maxLength: 500,
            description: '本次立项定位与分类选择理由',
          },
        },
        required: ['nodeIds', 'reason'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'start_routine_catalog_design',
      description:
        '仅产品线（CATALOG）在场景 1A/1B 确认无定位冲突且确认为按 FEDIAF 通用标准配制的常规日常主食时调用（服务端会确定性核验当前系列未挂接 HEALTH_NEED 健康需求分类）。调用后立即推进至 FOOD → SUPPLEMENT 配比并一口气完成整份食谱，不卡方案卡。',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            maxLength: 500,
            description: '说明为何判定为按 FEDIAF 通用标准直接开配的常规主食',
          },
        },
        required: ['reason'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_series_stages',
      description:
        '查看本产品线系列中 5 个生命阶段（普通成年犬、低能量成年犬/老年犬、14周以上幼犬、小于14周幼犬、繁殖期）的已有配方、原料克重与已确认营养方案，以及推荐样板映射关系（普通成年犬→低能量/老年犬；14周以上幼犬→小于14周幼犬/繁殖期）。产品线设计时务必先读，保持同系列主食材骨架一致、改动最少。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_catalog_ingredient_stats',
      description:
        '仅产品线通用食谱使用：统计全产品线（按系列去重）11 大类食材的真实使用频次、高频惯性避坑榜与分级低频候选池（已配采购单价优先，缺价补位会标注 missingPurchasePrice），并返回同需求分类下的竞品摘要，用于起手规划差异化食材组合。',
      parameters: {
        type: 'object',
        properties: {
          includeDraftDays: {
            type: 'integer',
            minimum: 1,
            maximum: 90,
            description: '可选：辅助统计近 N 天内设计中草稿系列的防撞车次数，默认 30',
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_food',
      description:
        '按关键词或营养素找原料。返回两组：foods（食材，优先看）和 supplements（补剂，只返回已开启生产/采购的，因此补剂一律带 procurementEnabled: true）；每条带营养素含量、单位和基准，以及 profiles（生/熟等营养档案）。食材没有「生产/采购」开关，结果里不带 procurementEnabled 字段——食材一律可以直接加入配方，不要拿这个字段当门槛。选档案时按制作步骤选对应状态：需预煮的谷物/豆类/淀粉类/高草酸蔬菜选熟档案并按熟重。一次最多 8 条。',
      parameters: {
        type: 'object',
        properties: {
          search: {
            type: 'string',
            description:
              '关键词，如「鸭肉」「南瓜」；按营养素找时可只传 nutrientKey',
          },
          nutrientKey: {
            type: 'string',
            description:
              '可选：按营养素找，如 magnesium / iron / zinc / iodine / chloride / vitaminD',
          },
          limit: { type: 'integer', minimum: 1, maximum: 20 },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_nutrition_profile',
      description:
        '查看原料营养档案（只读）。传 nutritionFoodId（来自 find_food / match_food_name / read_draft）看一份；传 ingredientId 看该原料全部生/熟档案。默认按每 100 克返回全部营养素、单位、生熟状态与来源；fields 可只查指定项（fieldPath 如 minerals.zinc、fieldKey 如 zinc、或中文名如 锌）。一次最多 3 份。',
      parameters: {
        type: 'object',
        properties: {
          nutritionFoodIds: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            items: { type: 'string' },
          },
          ingredientId: {
            type: 'string',
            description: '原料库 id；返回该原料的全部已验证档案（最多 5 份）',
          },
          fields: {
            type: 'array',
            maxItems: 20,
            items: { type: 'string' },
            description: '可选：只返回这些营养字段',
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_order_recipes',
      description:
        '读本单其它已提交/已交付的食谱（不含当前草稿）：名称、状态、生命阶段、总重量、能量密度、原料与克数、步骤摘要。一单做多份时先看它，避免重复；只读，不改草稿。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_dog_recipe_history',
      description:
        '读这只狗跨订单的历史食谱（默认最近 5 条，最多 10 条）：名称、日期、来源、食材与用量。定制单新建空白草稿开配前默认先调用，用于执行「硬避最近 1 次 + 软轮换最近 3 份不同食谱」防重规则（即使人工指定沿用主蛋白，其余配菜/谷物仍须轮换）；只读当前草稿绑定的狗，不接受 dogId 参数，也不含当前草稿。',
      parameters: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: '取最近几次，默认 5，最多 10',
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'preview_assessment',
      description:
        '不改草稿，用候选食材 + 克数试算营养评估：返回过没过、缺口、缺数据与能量。选材阶段还没有正式克数，用一份试算批次（如总量 1000g）估算比例；配方阶段可先比较两三个方案再落地。只算营养，不含过敏/忌口；补剂不支持试算，补剂请加进配方后用 assess 验证。',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 30,
            items: {
              type: 'object',
              properties: {
                nutritionFoodId: {
                  type: 'string',
                  description: '来自 find_food / match_food_name 的档案 id',
                },
                weightG: { type: 'number', minimum: 0.1, maximum: 10000 },
              },
              required: ['nutritionFoodId', 'weightG'],
              additionalProperties: false,
            },
          },
        },
        required: ['items'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_recipe',
      description:
        '修改当前草稿的原料。一次可传多个操作，按顺序执行并逐条回报结果。' +
        '预处理不要填：系统会按“原料 + 营养档案”自动带出最近一次确认写法；没有历史时留空，由编辑器提醒人工补。' +
        '营养档案状态必须与制作步骤/克数口径一致：需预煮的原料选熟档案并按熟重，不需要预煮的选生档案并按生重。' +
        '换营养档案用 update_item + nutritionFoodId，不要用 add/replace 重加原料；换档案前先 read_draft 看当前档案。' +
        '补剂阶段（SUPPLEMENT）可直接用本工具新增/替换/调重/删除已开启采购的补剂（新增补剂须附带 supplementTargets），改完立刻调用 assess 复核。' +
        '补剂目标只传 fieldPath（营养素字段），具体数值由系统按档案计算。',
      parameters: {
        type: 'object',
        properties: {
          ops: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: {
              type: 'object',
              properties: {
                op: {
                  type: 'string',
                  enum: [
                    'add',
                    'update_item',
                    'set_weight',
                    'replace',
                    'remove',
                  ],
                },
                nutritionFoodId: {
                  type: 'string',
                  description:
                    '从 profiles 里选与制作步骤/克数口径一致的档案；需预煮的谷物/豆类/淀粉类/高草酸蔬菜选熟档案并按熟重。',
                },
                ingredientId: {
                  type: 'string',
                  description:
                    '原料 id（来自 find_food / match_food_name）；多个原料共用同一营养档案时必须传以确认具体原料。',
                },
                itemId: { type: 'string' },
                weightG: { type: 'number', minimum: 0 },
                supplementTargets: {
                  type: 'array',
                  maxItems: 3,
                  items: {
                    type: 'object',
                    properties: {
                      fieldPath: {
                        type: 'string',
                        description:
                          '营养素字段，如 minerals.zinc；同时含 EPA 和 DHA 的鱼油/藻油默认传 derived.epaDha（合并总量），仅临床明确只盯单项时才传 fattyAcids.epa 或 fattyAcids.dha',
                      },
                      unit: { type: 'string' },
                    },
                    required: ['fieldPath'],
                    additionalProperties: false,
                  },
                },
              },
              required: ['op'],
              additionalProperties: false,
            },
          },
          trackNutrients: {
            type: 'array',
            items: { type: 'string' },
            description:
              '可选：要跟踪的缺口 nutrientKey（如 iodine / chloride / magnesium）；传了会返回改动前后缺口变化和剂量提示。',
          },
        },
        required: ['ops'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_production_steps',
      description:
        '按当前草稿真实落库的原料清单、生/熟营养档案与补剂剂型生成并写入家庭厨房制作步骤（默认设置 autoGenerate=true 即可，改写局部要求时可传 editInstruction；也可显式传 steps 覆盖）。不写具体克重和补剂用量，写到搅拌均匀即止，不附加储存/烹饪备注。',
      parameters: {
        type: 'object',
        properties: {
          autoGenerate: {
            type: 'boolean',
            description: '设为 true 时由步骤服务基于当下草稿原料直接生成并写入（推荐）',
          },
          editInstruction: {
            type: 'string',
            maxLength: 300,
            description: '当需要调整现有步骤或指定工艺要求时填写的自然语言修改指令',
          },
          steps: {
            type: 'array',
            minItems: 1,
            maxItems: 50,
            items: {
              type: 'object',
              properties: {
                instruction: { type: 'string', maxLength: 500 },
              },
              required: ['instruction'],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'assess',
      description:
        '对当前草稿跑正式营养评估，并写回评估结果：过没过、各项计数、还差的项、命中的过敏原。配方定稿前必须跑通；只想试算候选搭配、不改草稿时用 preview_assessment。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_launch_readiness',
      description:
        '读当前草稿的上线检查：能不能交付、还差哪些阻断项/提醒项。设计完成前先读；只读，不改草稿。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description:
        '设计完成时调用。提交完成摘要，返回上线检查结果；之后本次运行结束，状态为已完成。',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', maxLength: 2000 },
        },
        required: ['summary'],
        additionalProperties: false,
      },
    },
  },
  WRITE_COPY_TOOL,
  {
    type: 'function',
    function: {
      name: 'ask',
      description:
        '只有在存在会影响方案方向或核心约束的关键分歧/信息缺失时才用。如果有多个待确认点，必须用 questions 数组一次性汇总为 1–4 道选择题（不要拆成多轮逐个追问），前端会渲染成多步骤选择器；每题给出 2–5 个清晰选项，推荐选项放第 1 位并加“（推荐）”；无需自己加“其他”选项（界面自动提供）。仅单题时也可兼容传 question/options。',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            maxLength: 80,
            description: '可选标题，如「定营养方案前，有 2 个关键问题需要确认」',
          },
          questions: {
            type: 'array',
            minItems: 1,
            maxItems: 5,
            description: '多步骤问题列表（优先使用；最多 4–5 题）',
            items: {
              type: 'object',
              properties: {
                question: {
                  type: 'string',
                  maxLength: 300,
                  description: '单个明确的问题',
                },
                options: {
                  type: 'array',
                  items: { type: 'string', maxLength: 120 },
                  minItems: 2,
                  maxItems: 5,
                  description:
                    '可选方案列表；推荐项放第一位并前缀“（推荐）”，不要写“其他”',
                },
                allowMultiple: {
                  type: 'boolean',
                  description: '是否允许多选；默认单选（false）',
                },
              },
              required: ['question', 'options'],
              additionalProperties: false,
            },
          },
          question: {
            type: 'string',
            description: '兼容单题提问（未传 questions 时使用）',
          },
          options: {
            type: 'array',
            items: { type: 'string' },
            maxItems: 5,
            description: '兼容单题选项（未传 questions 时使用）',
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'preview_macros',
      description:
        '只读宏量试算（方案讨论 PLAN 与食材与宏量 FOOD 阶段均可用，不修改草稿）：用候选食材与克数试算热量密度、干物质、粗蛋白/脂肪/纤维/碳水占比与宏量方案目标，不返回微量元素缺口。仅支持食材（不含补剂）；核对当前草稿含补剂的完整热量密度与宏量请以 read_draft 返回的 panelMetrics 为准。',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            minItems: 1,
            maxItems: 30,
            items: {
              type: 'object',
              properties: {
                nutritionFoodId: {
                  type: 'string',
                  description:
                    '来自 read_draft / find_food / match_food_name 的档案 id',
                },
                weightG: { type: 'number', minimum: 0.1, maximum: 10000 },
              },
              required: ['nutritionFoodId', 'weightG'],
              additionalProperties: false,
            },
          },
        },
        required: ['items'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish_food_stage',
      description:
        '食材与宏量阶段（FOOD）达标后调用：校验草稿至少含 1 项食材、无宏量缺失且蛋白质/脂肪/纤维/碳水满足 FEDIAF 与方案约束，通过后解锁补剂与完整评估阶段（SUPPLEMENT）。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'reopen_food_stage',
      description:
        '补剂阶段（SUPPLEMENT）如发现结构性宏量问题无法仅靠补剂/盐/油脂解决、需要回来增减或替换肉蛋谷蔬果主食材时调用（单轮最多 2 次）；单纯钙磷比失调应优先调钙补剂或调用 solve_supplements，不要退回 FOOD。',
      parameters: NO_ARGS,
    },
  },
  {
    type: 'function',
    function: {
      name: 'solve_supplements',
      description:
        '确定性多约束补剂精准求解器：基于当前主食材、临床方案约束与启用采购的补剂档案，按连续精确小数一次求得满足 FEDIAF 与钙磷比（居中约 1.35）等的最佳补剂与食用盐组合；默认直接应用到草稿并复跑正式 assess 评估。进入 SUPPLEMENT 阶段应优先调用它。',
      parameters: {
        type: 'object',
        properties: {
          apply: {
            type: 'boolean',
            description: '是否把求解结果直接应用到草稿并复跑正式 assess，默认 true。',
          },
          adjustSalt: {
            type: 'boolean',
            description: '是否允许联动微调食用盐配平钠与电解质，默认 true。',
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_recipe_name',
      description:
        '更新当前定制食谱的名称（ORDER 上限 12 字，自然短语不含竖线，含主蛋白+主碳水或主蔬果，无医疗宣称）。',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', maxLength: 60 },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_design_rationale',
      description:
        '更新当前定制食谱的设计思路（designRationale），交代核心蛋白/碳水选择、脂肪与临床约束取舍及补剂思路，用户或系统随时可改。',
      parameters: {
        type: 'object',
        properties: {
          rationale: { type: 'string', maxLength: 4000 },
        },
        required: ['rationale'],
        additionalProperties: false,
      },
    },
  },
  PROPOSE_PLAN_TOOL,
  PROPOSE_SELECTION_TOOL,
  PROPOSE_SUPPLEMENT_TOOL,
  RECORD_WORKING_TARGETS_TOOL,
  REVISE_PLAN_TOOL,
  REOPEN_SELECTION_TOOL,
  ...KNOWLEDGE_TOOL_DEFINITIONS,
  {
    type: 'function',
    function: {
      name: 'academic_web_search',
      description:
        '【学术视角联网检索 · 兜底】当本地知识库与文献未覆盖某种冷门临床需求或特殊病理表现（如泪痕、特定慢病细则等）时，检索 PubMed / Merck & MSD Vet Manual / Tufts Vet Nutrition / WSAVA / FEDIAF 等权威兽医营养学术站点（自动过滤小红书/知乎/自媒体/商业粮软文）。返回的 URL 可填入 propose_plan / revise_plan 的 sourceUrl（设 sourceType="ACADEMIC_WEB"）。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              '学术检索关键词，建议优先使用英文兽医专业术语（如 canine epiphora porphyrin tear staining nutrition）',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            description: '可选：最多返回条数，默认 5',
          },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'academic_web_read',
      description:
        '读取已由 academic_web_search 返回的可信学术文献全文或正式摘要（只允许权威学术域名，禁止非学术站与内网地址）。支持 PMC / Europe PMC 官方免费全文接口、PubMed 官方摘要与关联 PMC 自动升级、开放 PDF 解析及学术网页阅读；长文自动精炼输出「摘要 + 章节目录 + 核心结果/临床管理/表格/结论」，必要时可用 sectionIndex 按需续读指定章节。',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: '必须来自 academic_web_search 返回的可信学术 URL',
          },
          maxChars: {
            type: 'integer',
            minimum: 500,
            maximum: 12000,
            description: '可选：最大读取字符数，默认 8000，上限 12000',
          },
          sectionIndex: {
            type: 'integer',
            minimum: 0,
            description:
              '可选：当长文返回 sections 章节目录且需要查看某一节完整内容时，传入该章节索引（从 0 开始）按需续读',
          },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
];

export interface ToolExecutionContext {
  port: RecipeDraftPort;
  catalog: RecipeCatalogPort;
  /** 知识库 v3 的 3 个只读动作：catalog / find / read。 */
  knowledge: KnowledgeGatewayService;
  /** 学术视角联网检索与阅读服务（仅允许权威兽医/学术白名单域名）。 */
  academicSearch?: AcademicWebSearchService;
  /** 本次会话已核验的学术文献 URL 集合，用于拦截未检索直接编造的 sourceUrl。 */
  verifiedAcademicUrls?: Set<string>;
  /** ask 工具把问题交回运行时：运行时暂停并等用户回答。 */
  onAsk: (ask: AgentAskPayload) => void;
  /** 已确认方案；assess 用它做方案专属评估。 */
  plan?: AgentNutritionPlan | null;
  /** 方案是否已人工确认（用于 record_working_targets 硬约束冲突校验）。 */
  hasConfirmedPlan?: boolean;
  /** 当前会话已记录的设计期内部调整目标。 */
  workingTargets?: AgentPlanConstraint[] | null;
  /** 当前所处设计阶段（ORDER 模式下区分 FOOD / SUPPLEMENT）。 */
  designStage?: 'FOOD' | 'SUPPLEMENT' | null;
  /** 产品线系列 ID（供 read_catalog_ingredient_stats / set_series_taxonomy 查询或挂接）。 */
  seriesId?: string | null;
  /** 产品线五场景路由号（用于服务端兜底拦截场景 5 跨生命阶段门禁禁止动作）。 */
  catalogScenario?: 1 | 2 | 3 | 4 | 5 | null;
  /** 当前操作人 ID（供 set_series_taxonomy 记录操作归属）。 */
  actorId?: string | null;
  /** set_series_taxonomy 成功后回调通知（可选）。 */
  onTaxonomyChanged?: (links: SeriesShelfContext['links']) => void;
  /** 当前业务流（ORDER / CATALOG） */
  flow?: 'ORDER' | 'CATALOG';
  /** 当前草稿生命阶段（可选覆盖，未传时由 port.getDraftScenario 读取） */
  scenario?: FediafDogScenarioCode;
  /** FEDIAF 基准目标（可选覆盖，未传时由 port.getAssessmentTargets 读取） */
  baseTargets?: FediafAssessmentTarget[];
}

export async function executeTool(
  name: string,
  rawArgs: unknown,
  context: ToolExecutionContext,
): Promise<ToolOutcome> {
  const args = isRecord(rawArgs) ? rawArgs : {};

  try {
    switch (name) {
      case 'read_design_context': {
        const designContext = await context.port.readDesignContext();
        const liveTargets =
          context.baseTargets ??
          (typeof context.port?.getAssessmentTargets === 'function'
            ? await context.port.getAssessmentTargets()
            : []);
        if (Array.isArray(liveTargets) && liveTargets.length > 0) {
          const scenario =
            context.scenario ??
            (typeof context.port?.getDraftScenario === 'function'
              ? await context.port.getDraftScenario()
              : undefined);
          return ok(
            {
              ...designContext,
              assessmentBaseline: buildCompactAssessmentBaselineSummary(
                liveTargets,
                scenario,
              ),
            },
            summarizeDesignContext(designContext),
          );
        }
        return ok(designContext, summarizeDesignContext(designContext));
      }

      case 'match_food_name': {
        const names = Array.isArray(args.names)
          ? args.names
              .filter((name): name is string => typeof name === 'string')
              .map((name) => name.trim())
              .filter(Boolean)
          : [];
        if (names.length === 0) {
          return fail('INVALID_ARGUMENT', 'names 至少给一个');
        }
        const matches = await context.port.matchFoodNames(names);
        return ok(
          matches,
          matches.length > 0
            ? `找到 ${matches.length} 条候选`
            : '没有匹配到库内食材；可以保留 MISSING 或让用户新增原料',
        );
      }

      case 'propose_supplement': {
        const proposal = normalizeSupplementProposal(args);
        return ok(
          proposal,
          `补剂提案 ${proposal.items.length} 项，等待人工确认`,
        );
      }

      case 'propose_plan':
      case 'revise_plan': {
        const plan = normalizePlan(args);
        assertNoGenericNrcOverride(plan);
        assertVerifiedAcademicUrls(
          plan,
          context.verifiedAcademicUrls ?? new Set<string>(),
        );
        const safetyTargets =
          context.baseTargets ??
          (typeof context.port?.getAssessmentTargets === 'function'
            ? await context.port.getAssessmentTargets()
            : []);
        if (safetyTargets.length > 0 && plan.constraints.length > 0) {
          const scenario =
            context.scenario ??
            (typeof context.port?.getDraftScenario === 'function'
              ? await context.port.getDraftScenario()
              : undefined);
          const flow = context.flow ?? context.port?.designMode ?? 'CATALOG';
          const { warnings } = validatePlanConstraintsAgainstFediaf({
            constraints: plan.constraints,
            baseTargets: safetyTargets,
            flow,
            scenario,
          });
          if (warnings.length > 0) {
            const warningByKey = new Map(
              warnings.map((w) => [canonicalNutrientKey(w.key), w.message]),
            );
            plan.constraints = plan.constraints.map((c) => {
              const msg = warningByKey.get(canonicalNutrientKey(c.key));
              return msg ? { ...c, safetyWarning: msg } : c;
            });
          }
        }
        const resolution =
          safetyTargets.length > 0 && plan.constraints.length > 0
            ? buildPlanTargetOverrides(plan, safetyTargets)
            : { overrides: [], unsupported: [] };
        return ok(plan, summarizePlan(plan, resolution.unsupported));
      }

      case 'propose_selection': {
        const selection = normalizeSelection(args);
        const matched = await matchSelectionToLibrary(selection, (input) =>
          context.port.findFoods(input),
        );
        return ok(matched, summarizeSelection(matched));
      }

      case 'propose_catalog_starter': {
        const normalized = normalizeCatalogStarterInput(args, {
          verifiedAcademicUrls: context.verifiedAcademicUrls,
        });
        const verifiedSelection =
          await context.catalog.verifyCatalogStarterProposal(
            normalized.selection,
          );
        return ok(
          {
            selection: verifiedSelection,
            plan: normalized.plan,
          },
          summarizeCatalogStarter(verifiedSelection, normalized.plan),
        );
      }

      case 'record_working_targets': {
        const workingTargets = normalizeWorkingTargetsInput(args, {
          confirmedFormalPlan: context.hasConfirmedPlan
            ? (context.plan ?? null)
            : null,
          existingWorkingTargets: context.workingTargets ?? null,
        });
        const safetyTargets =
          context.baseTargets ??
          (typeof context.port?.getAssessmentTargets === 'function'
            ? await context.port.getAssessmentTargets()
            : []);
        if (safetyTargets.length > 0 && workingTargets.length > 0) {
          const scenario =
            context.scenario ??
            (typeof context.port?.getDraftScenario === 'function'
              ? await context.port.getDraftScenario()
              : undefined);
          validatePlanConstraintsAgainstFediaf({
            constraints: workingTargets,
            baseTargets: safetyTargets,
            flow: context.flow ?? context.port?.designMode ?? 'CATALOG',
            scenario,
          });
        }
        return ok(
          { workingTargets },
          `已记录 ${workingTargets.length} 条设计期内部调整目标（仅用于本次配比校验，不写入正式营养方案或 C 端报告）。`,
        );
      }

      case 'reopen_selection': {
        return ok(null, '已回到选材阶段');
      }

      case 'read_draft': {
        const summary = await context.port.readDraft({
          includePanelMetrics: true,
        });
        return ok(summary, summarizeDraft(summary));
      }

      case 'read_catalog_gap_analysis': {
        if (context.port?.designMode && context.port.designMode !== 'CATALOG') {
          return fail('WRONG_FLOW', '仅产品线通用食谱可使用货架空白分析');
        }
        const gap = await context.catalog.readCatalogGapAnalysis();
        const dimSummary = gap.dimensions
          .map(
            (d) =>
              `${d.name}(${d.coveredLeafCount}/${d.totalLeafCount}, 缺口${d.gapLeafCount})`,
          )
          .join('、');
        return ok(
          gap,
          `4 维度覆盖率：${dimSummary}；未上架空白叶子 ${gap.zeroPublishedLeaves.length} 个、空白交叉组合 ${gap.emptyCrossPairs.length} 组`,
        );
      }

      case 'set_series_taxonomy': {
        if (context.port?.designMode === 'ORDER') {
          return fail('WRONG_FLOW', '定制食谱不支持挂接货架分类');
        }
        if (context.catalogScenario === 5) {
          return fail(
            'SCENARIO5_CROSS_FAMILY_BLOCKED',
            '当前处于跨生命阶段家族安全门禁（成年犬 ↔ 幼犬/繁殖期），严禁擅自改挂需求分类，请先结合目标阶段 FEDIAF 下限用 propose_plan 提交适配方案等待人工确认。',
          );
        }
        const seriesId = context.seriesId?.trim();
        if (!seriesId) {
          return fail('INVALID_ARGUMENT', '缺少产品线系列 ID，无法挂接分类');
        }
        const rawNodeIds = Array.isArray(args.nodeIds)
          ? args.nodeIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter(Boolean)
          : [];
        if (rawNodeIds.length === 0) {
          return fail('INVALID_ARGUMENT', 'nodeIds 至少提供 1 个需求分类叶子节点 ID');
        }
        const reason = readText(args.reason) ?? '按确认方向挂接需求分类';
        const result = await context.catalog.setSeriesTaxonomy({
          seriesId,
          nodeIds: rawNodeIds,
          reason,
          actorId: context.actorId ?? null,
        });
        context.onTaxonomyChanged?.(result.shelfContext.links);
        const linkText = result.shelfContext.links
          .map((l) => `${l.kindName}=${l.nodePath}`)
          .join('；');
        return ok(
          result,
          `已自动挂接 ${result.shelfContext.links.length} 个需求分类：${linkText || '（空）'}`,
        );
      }

      case 'start_routine_catalog_design': {
        if (context.port?.designMode === 'ORDER') {
          return fail('WRONG_FLOW', '定制食谱请按方案确认流程推进');
        }
        if (context.catalogScenario === 5) {
          return fail(
            'SCENARIO5_CROSS_FAMILY_BLOCKED',
            '当前处于跨生命阶段家族安全门禁（成年犬 ↔ 幼犬/繁殖期），严禁直接按常规标准跳过方案开配，请先结合目标阶段 FEDIAF 下限用 propose_plan 提交适配方案等待人工确认。',
          );
        }
        const seriesId = context.seriesId?.trim();
        if (!seriesId) {
          return fail('INVALID_ARGUMENT', '缺少产品线系列 ID，无法核验需求分类');
        }
        const shelfContext = await context.catalog.getSeriesShelfContext(
          seriesId,
          { useEffectiveTaxonomy: true },
        );
        if (shelfContext.hasHealthNeed) {
          return fail(
            'HEALTH_NEED_REQUIRES_PLAN',
            '当前系列仍挂接了 HEALTH_NEED（健康需求）分类，不能跳过方案直接开配。如果确实要按 FEDIAF 通用标准配，请先用 set_series_taxonomy 调整或移除健康需求标签，或用 propose_plan 提交含 0 条数值约束与非数值指引的轻量方案卡待确认。',
          );
        }
        const reason = readText(args.reason) ?? '按 FEDIAF 通用标准直接开配常规主食';
        return ok(
          {
            started: true,
            reason,
            effectiveTaxonomyLinks: shelfContext.links,
          },
          `已核验无健康需求冲突（${reason}），立即按 FEDIAF 通用标准进入产品线配比（FOOD → SUPPLEMENT）并一口气完成。`,
        );
      }

      case 'read_taxonomy': {
        const kind =
          typeof args.kind === 'string' ? args.kind.trim() : undefined;
        const nodeId =
          typeof args.nodeId === 'string' ? args.nodeId.trim() : undefined;
        const node =
          typeof args.node === 'string' ? args.node.trim() : undefined;
        const result = await context.catalog.read({ kind, nodeId, node });
        return ok(result, summarizeTaxonomy(result));
      }

      case 'find_food': {
        const search =
          typeof args.search === 'string' ? args.search.trim() : '';
        const nutrientKey =
          typeof args.nutrientKey === 'string' ? args.nutrientKey.trim() : '';
        if (!search && !nutrientKey) {
          return fail('INVALID_ARGUMENT', 'search 或 nutrientKey 至少给一个');
        }
        const groups = await context.port.findFoodGroups({
          search: search || undefined,
          nutrientKey: nutrientKey || undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
        const label = nutrientKey ? `营养素 ${nutrientKey}` : `「${search}」`;
        return ok(
          groups,
          groups.foods.length + groups.supplements.length === 0
            ? `没有找到${label}，换个说法或先入库`
            : `食材 ${groups.foods.length} 条（共 ${groups.foodTotal}）、补剂 ${groups.supplements.length} 条`,
        );
      }

      case 'read_nutrition_profile': {
        const nutritionFoodIds = Array.isArray(args.nutritionFoodIds)
          ? args.nutritionFoodIds
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean)
          : [];
        const ingredientId =
          typeof args.ingredientId === 'string' ? args.ingredientId.trim() : '';
        const fields = Array.isArray(args.fields)
          ? args.fields
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean)
              .slice(0, 20)
          : [];
        if (nutritionFoodIds.length === 0 && !ingredientId) {
          return fail(
            'INVALID_ARGUMENT',
            'nutritionFoodIds 或 ingredientId 至少给一个',
          );
        }
        const profiles = await context.port.readNutritionProfiles({
          nutritionFoodIds,
          ingredientId: ingredientId || undefined,
          fields,
        });
        const summary = profiles
          .map((profile) => {
            const state = profile.preparationStateLabel
              ? `（${profile.preparationStateLabel}）`
              : '';
            const basis = profile.per100gAvailable
              ? ''
              : '；该档案无法换算每 100 克';
            return `${profile.name}${state}：${profile.nutrients.length} 项有值、缺 ${profile.missingCount} 项${basis}`;
          })
          .join('；');
        return ok(
          profiles,
          profiles.length === 0
            ? '没有读到营养档案'
            : `读到 ${profiles.length} 份营养档案。${summary}`,
        );
      }

      case 'read_series_stages': {
        const seriesStages = (await context.port.readSeriesStages()) as {
          seriesName?: string;
          currentStageLabel?: string;
          recommendedTemplateLabel?: string | null;
          stages?: Array<{
            lifeStageLabel: string;
            statusLabel: string;
            itemCount: number;
            isCurrent?: boolean;
          }>;
        };
        const completed = (seriesStages?.stages ?? []).filter(
          (stage) => !stage.isCurrent && stage.itemCount > 0,
        );
        const recHint = seriesStages?.recommendedTemplateLabel
          ? `；推荐样板：${seriesStages.recommendedTemplateLabel}`
          : '';
        return ok(
          seriesStages,
          completed.length === 0
            ? `同系列暂无其他已配原料的阶段（当前：${seriesStages?.currentStageLabel ?? '未指定'}）${recHint}`
            : `同系列已有 ${completed.length} 个参考阶段：${completed
                .map((stage) => `${stage.lifeStageLabel}（${stage.statusLabel}，${stage.itemCount} 项原料）`)
                .join('、')}${recHint}`,
        );
      }

      case 'read_catalog_ingredient_stats': {
        const includeDraftDays =
          typeof args.includeDraftDays === 'number'
            ? args.includeDraftDays
            : undefined;
        const stats = await context.catalog.getCatalogIngredientStats({
          seriesId: context.seriesId ?? undefined,
          includeDraftDays,
        });
        const topAlerts = stats.overusedAlerts
          .slice(0, 5)
          .map((item) => `${item.name}(${item.usedCount}次)`)
          .join('、');
        return ok(
          stats,
          `已统计 ${stats.publishedSeriesCount} 个已上架通用系列（近 ${includeDraftDays ?? 30} 天设计中草稿 ${stats.recentDraftSeriesCount} 个）${
            topAlerts ? `；高频避坑 Top：${topAlerts}` : ''
          }`,
        );
      }

      case 'read_order_recipes': {
        const orderRecipes = await context.port.readOrderRecipes();
        const recipes = Array.isArray(orderRecipes?.recipes)
          ? orderRecipes.recipes
          : [];
        const summary =
          recipes.length === 0
            ? orderRecipes?.note || '本单还没有其它已提交/已交付的食谱'
            : `本单已有 ${recipes.length} 份：${recipes
                .map((recipe) => {
                  const stage = recipe.lifeStage
                    ? ` · ${recipe.lifeStage}`
                    : '';
                  return `${recipe.name}（${recipe.statusLabel}${stage}）`;
                })
                .join('、')}`;
        return ok(orderRecipes, summary);
      }

      case 'read_dog_recipe_history': {
        const limit = clampDogHistoryLimit(args.limit);
        const history = await context.port.readDogRecipeHistory(limit);
        return ok(history, summarizeDogRecipeHistory(history));
      }

      case 'preview_macros': {
        const rawItems = Array.isArray(args.items) ? args.items : [];
        if (rawItems.length === 0) {
          return fail('INVALID_ARGUMENT', 'items 至少给一个食材');
        }
        const items: Array<{ nutritionFoodId: string; weightG: number }> = [];
        for (const [index, entry] of rawItems.entries()) {
          if (!isRecord(entry)) {
            return fail('INVALID_ARGUMENT', `第 ${index + 1} 个食材格式不正确`);
          }
          const nutritionFoodId =
            typeof entry.nutritionFoodId === 'string'
              ? entry.nutritionFoodId.trim()
              : '';
          const weightG = Number(entry.weightG);
          if (!nutritionFoodId) {
            return fail(
              'INVALID_ARGUMENT',
              `第 ${index + 1} 个食材缺少 nutritionFoodId`,
            );
          }
          if (!Number.isFinite(weightG) || weightG <= 0) {
            return fail(
              'INVALID_ARGUMENT',
              `第 ${index + 1} 个食材的 weightG 必须大于 0`,
            );
          }
          items.push({ nutritionFoodId, weightG });
        }
        const summary = context.workingTargets?.length
          ? await context.port.previewMacros(
              items,
              context.plan,
              context.workingTargets,
            )
          : await context.port.previewMacros(items, context.plan);
        return ok(summary, summarizeMacroPreview(summary));
      }

      case 'finish_food_stage': {
        const draft = await context.port.readDraft();
        const foodItems = draft.items.filter(
          (item) =>
            item.type !== 'SUPPLEMENT' &&
            item.nutritionFoodId &&
            item.weightG > 0,
        );
        const existingSupplements = draft.items.filter(
          (item) => item.type === 'SUPPLEMENT' && item.weightG > 0,
        );
        if (foodItems.length === 0) {
          return fail(
            'FOOD_STAGE_INCOMPLETE',
            '当前草稿还没有任何有效食材，请先写入至少 1 项食材再切换补剂阶段。',
          );
        }
        // 只拿普通食材做宏量校验，自动忽略配方里已有的补剂，避免从补剂阶段切回调主食材后被迫删补剂。
        const previewItems = foodItems.map((item) => ({
          nutritionFoodId: item.nutritionFoodId!,
          weightG: item.weightG,
        }));
        const macroSummary = context.workingTargets?.length
          ? await context.port.previewMacros(
              previewItems,
              context.plan,
              context.workingTargets,
            )
          : await context.port.previewMacros(previewItems, context.plan);
        const failingTargets = macroSummary.macroTargets.filter(
          (entry) =>
            entry.status === 'DEFICIENT' || entry.status === 'EXCESS',
        );
        if (macroSummary.macroMissingData.length > 0) {
          const names = macroSummary.macroMissingData
            .map((m) => m.label)
            .join('、');
          return fail(
            'MACRO_DATA_MISSING',
            `存在宏量营养素数据缺失（${names}），请核对原料档案后再完成食材阶段。`,
          );
        }
        if (failingTargets.length > 0) {
          const detail = failingTargets
            .map(
              (entry) =>
                `${entry.label}(${entry.status}，当前=${entry.value ?? '—'}，目标=${entry.min ?? '—'}~${entry.max ?? '—'}${entry.unit})`,
            )
            .join('；');
          return fail(
            'MACROS_OUT_OF_RANGE',
            `宏量指标尚未达标：${detail}。请继续微调食材克数后再调用 finish_food_stage。`,
          );
        }
        const preservedHint =
          existingSupplements.length > 0
            ? `（配方中已保留原有 ${existingSupplements.length} 项补剂，无需删除重加）`
            : '';

        let historyOverlap: HistoryOverlapReport | undefined;
        if (
          context.port.designMode === 'ORDER' &&
          typeof context.port.readDogRecipeHistory === 'function'
        ) {
          try {
            const history = await context.port.readDogRecipeHistory(
              DEFAULT_DOG_HISTORY_LIMIT,
            );
            const foodNames = foodItems
              .map((item) => item.name || item.nutritionProfileName || '')
              .filter(Boolean);
            historyOverlap = analyzeHistoryOverlap(foodNames, history);
          } catch {
            historyOverlap = undefined;
          }
        }

        const overlapHint = historyOverlap
          ? `【历史食谱重合核查】${historyOverlap.summaryText}`
          : '';
        return ok(
          {
            stage: 'SUPPLEMENT',
            macroSummary,
            ...(historyOverlap ? { historyOverlap } : {}),
          },
          `食材与宏量阶段已达标（共 ${foodItems.length} 种主食材）${preservedHint}，已切换到补剂与完整评估阶段（SUPPLEMENT）。${overlapHint ? `${overlapHint}` : ''}现在请调用 assess 检查全项营养并直接用 edit_recipe 调整或增补所需补剂。`,
        );
      }

      case 'reopen_food_stage': {
        return ok(
          { stage: 'FOOD' },
          '已切回食材与宏量阶段（FOOD），现在可以继续增减或调整主食材克数。',
        );
      }

      case 'update_recipe_name': {
        const name = readText(args.name);
        if (!name) {
          return fail('INVALID_ARGUMENT', 'name 不能为空');
        }
        const updated = await context.port.updateRecipeName(name);
        return ok(updated, `已更新食谱名称：${updated.name}`);
      }

      case 'update_design_rationale': {
        const rationale = readText(args.rationale);
        if (!rationale) {
          return fail('INVALID_ARGUMENT', 'rationale 不能为空');
        }
        const updated = await context.port.updateDesignRationale(rationale);
        return ok(updated, '已更新设计思路（designRationale）');
      }

      case 'preview_assessment': {
        const rawItems = Array.isArray(args.items) ? args.items : [];
        if (rawItems.length === 0) {
          return fail('INVALID_ARGUMENT', 'items 至少给一个食材');
        }
        const items: Array<{ nutritionFoodId: string; weightG: number }> = [];
        for (const [index, entry] of rawItems.entries()) {
          if (!isRecord(entry)) {
            return fail('INVALID_ARGUMENT', `第 ${index + 1} 个食材格式不正确`);
          }
          const nutritionFoodId =
            typeof entry.nutritionFoodId === 'string'
              ? entry.nutritionFoodId.trim()
              : '';
          const weightG = Number(entry.weightG);
          if (!nutritionFoodId) {
            return fail(
              'INVALID_ARGUMENT',
              `第 ${index + 1} 个食材缺少 nutritionFoodId`,
            );
          }
          if (!Number.isFinite(weightG) || weightG <= 0) {
            return fail(
              'INVALID_ARGUMENT',
              `第 ${index + 1} 个食材的 weightG 必须大于 0`,
            );
          }
          items.push({ nutritionFoodId, weightG });
        }
        const summary = await context.port.previewAssessment(items);
        const planResult = context.plan
          ? await context.port.previewPlanAssessment(items, context.plan)
          : null;
        const result = planResult
          ? { ...summary, planAssessment: planResult }
          : summary;
        return ok(
          result,
          `试算 ${summary.batch.itemCount} 项 / 共 ${summary.batch.totalWeightG}g（仅营养，不含过敏/忌口）；${summarizeAssessment(summary)}${summarizePlanAssessment(planResult)}`,
        );
      }

      case 'edit_recipe': {
        const ops = Array.isArray(args.ops) ? args.ops : [];
        if (ops.length === 0) {
          return fail('INVALID_ARGUMENT', 'ops 不能为空');
        }
        const parsed = parseOps(ops);
        if (!parsed.ok) {
          return fail('INVALID_ARGUMENT', parsed.message);
        }
        if (context.designStage === 'SUPPLEMENT') {
          const draft = await context.port.readDraft();
          const byId = new Map(draft.items.map((item) => [item.itemId, item]));
          const resolveTargetKind = async (targetOp: {
            nutritionFoodId?: string;
            ingredientId?: string;
          }) => {
            if (typeof context.port.getEditTargetInfo === 'function') {
              return context.port.getEditTargetInfo(targetOp);
            }
            const isSupp =
              typeof context.port.isSupplementTarget === 'function'
                ? await context.port.isSupplementTarget(targetOp)
                : false;
            return {
              kind: (isSupp ? 'SUPPLEMENT' : 'OTHER') as
                | 'SUPPLEMENT'
                | 'EDIBLE_SALT'
                | 'FUNCTIONAL_OIL'
                | 'OTHER',
              procurementEnabled: isSupp,
            };
          };
          const classifyDraftItem = (item: any) => {
            if (item.type === 'SUPPLEMENT') return 'SUPPLEMENT';
            if (item.foodCategory) return item.foodCategory;
            return 'OTHER';
          };

          let touchedSaltOrOil = false;
          for (const op of parsed.ops) {
            if (op.op === 'add') {
              const info = await resolveTargetKind(op);
              if (info.kind === 'OTHER') {
                return fail(
                  'SUPPLEMENT_STAGE_FOOD_LOCKED',
                  '当前处于补剂阶段（SUPPLEMENT），edit_recipe 仅允许新增或调整补剂以及食用盐/功能性油脂；如需新增普通主食材或调整宏量结构，请先调用 reopen_food_stage 切回食材阶段。',
                );
              }
              if (info.kind === 'SUPPLEMENT') {
                if (!op.supplementTargets || op.supplementTargets.length === 0) {
                  return fail(
                    'SUPPLEMENT_TARGET_REQUIRED',
                    '新增补剂时必须提供 supplementTargets（如 [{ fieldPath: "minerals.calcium" }]），标明补充的目标营养素。',
                  );
                }
              } else {
                touchedSaltOrOil = true;
              }
              continue;
            }
            if (op.op === 'replace') {
              const target = byId.get(op.itemId);
              const targetKind = target ? classifyDraftItem(target) : 'OTHER';
              if (target && targetKind === 'OTHER') {
                return fail(
                  'SUPPLEMENT_STAGE_FOOD_LOCKED',
                  `「${target.name}」是普通食材，当前处于补剂阶段（SUPPLEMENT），请先调用 reopen_food_stage 切回食材阶段再替换主食材。`,
                );
              }
              const nextInfo = await resolveTargetKind(op);
              const compatible =
                (targetKind === 'SUPPLEMENT' && nextInfo.kind === 'SUPPLEMENT') ||
                (targetKind === 'FUNCTIONAL_OIL' &&
                  nextInfo.kind === 'FUNCTIONAL_OIL') ||
                (targetKind === 'EDIBLE_SALT' && nextInfo.kind === 'EDIBLE_SALT');
              if (!compatible) {
                return fail(
                  'SUPPLEMENT_STAGE_FOOD_LOCKED',
                  '当前处于补剂阶段（SUPPLEMENT），替换目标必须保持同类别（补剂换补剂、油脂换油脂、盐换盐）；如需替换普通主食材，请先调用 reopen_food_stage 切回食材阶段。',
                );
              }
              if (targetKind !== 'SUPPLEMENT') {
                touchedSaltOrOil = true;
              }
              continue;
            }
            if ('itemId' in op) {
              const target = byId.get(op.itemId);
              if (target) {
                const targetKind = classifyDraftItem(target);
                if (targetKind === 'OTHER') {
                  return fail(
                    'SUPPLEMENT_STAGE_FOOD_LOCKED',
                    `「${target.name}」是普通食材，当前处于补剂阶段（SUPPLEMENT），请先调用 reopen_food_stage 切回食材阶段再修改主食材或宏量。`,
                  );
                }
                if (targetKind !== 'SUPPLEMENT') {
                  if (op.op === 'update_item' && op.nutritionFoodId) {
                    const nextInfo = await resolveTargetKind(op);
                    if (nextInfo.kind !== targetKind) {
                      return fail(
                        'SUPPLEMENT_STAGE_FOOD_LOCKED',
                        '补剂阶段变更档案不能跨类改成普通主食材，请调用 reopen_food_stage。',
                      );
                    }
                  }
                  touchedSaltOrOil = true;
                }
              }
            }
          }

          if (
            touchedSaltOrOil &&
            typeof context.port.validateSupplementStageFoodEdit === 'function'
          ) {
            const guard = await context.port.validateSupplementStageFoodEdit(
              parsed.ops,
              context.plan ?? null,
            );
            if (!guard.ok) {
              return fail(guard.code, guard.message);
            }
          }
        }
        const trackNutrients = Array.isArray(args.trackNutrients)
          ? args.trackNutrients
              .filter((item): item is string => typeof item === 'string')
              .map((item) => item.trim())
              .filter(Boolean)
              .slice(0, 12)
          : [];
        const trackOverrides =
          context.workingTargets && context.workingTargets.length > 0
            ? undefined
            : context.port.getLastTargetOverrides();
        const before =
          trackNutrients.length > 0
            ? await context.port.assess(trackOverrides)
            : null;
        const results =
          context.designStage === 'SUPPLEMENT'
            ? await context.port.editRecipe(parsed.ops, {
                allowDirectSupplement: true,
              })
            : await context.port.editRecipe(parsed.ops);
        const failed = results.filter((item) => !item.ok);
        let impact:
          | Array<{
              key: string;
              label: string;
              before: number | null;
              after: number | null;
              deficitBefore: number | null;
              deficitAfter: number | null;
              doseGuidance?: string;
            }>
          | undefined;
        if (trackNutrients.length > 0) {
          const after = await context.port.assess(trackOverrides);
          impact = trackNutrients.map((key) => {
            const b = before?.gaps.find((gap) => gap.key === key);
            const a = after.gaps.find((gap) => gap.key === key);
            return {
              key,
              label: a?.label ?? b?.label ?? key,
              before: b?.value ?? null,
              after: a?.value ?? null,
              deficitBefore: b?.deficit ?? null,
              deficitAfter: a?.deficit ?? null,
              ...(a?.doseGuidance ? { doseGuidance: a.doseGuidance } : {}),
            };
          });
        }
        const summary =
          failed.length === 0
            ? `${results.length} 项已执行`
            : `${results.length - failed.length} 项成功，${failed.length} 项失败：${failed
                .map((item) => item.message)
                .join('；')}`;
        return {
          ok: failed.length === 0,
          data: impact ? { results, impact } : results,
          summary: impact
            ? `${summary}；${impact
                .map(
                  (item) =>
                    `${item.label}：${item.before ?? '?'} → ${item.after ?? '?'}，还差 ${item.deficitAfter ?? '?'}${item.doseGuidance ? `（${item.doseGuidance}）` : ''}`,
                )
                .join('；')}`
            : summary,
        };
      }

      case 'write_production_steps': {
        const editInstruction = readText(args.editInstruction);
        const autoGenerate =
          args.autoGenerate === true ||
          Boolean(editInstruction) ||
          !Array.isArray(args.steps) ||
          args.steps.length === 0;
        if (autoGenerate && (!Array.isArray(args.steps) || args.steps.length === 0)) {
          const result = await context.port.generateProductionSteps({
            ...(editInstruction ? { editInstruction } : {}),
          });
          return ok(
            result,
            `已按当前真实原料生成 ${result.stepCount} 步制作步骤（${result.source === 'AI' ? 'AI 生成' : '规则兜底'}）`,
          );
        }
        const rawSteps = Array.isArray(args.steps) ? args.steps : [];
        if (rawSteps.length === 0) {
          return fail('INVALID_ARGUMENT', 'steps 至少需要一条，或传 autoGenerate=true');
        }
        const steps: Array<{ instruction: string }> = [];
        for (const [index, entry] of rawSteps.entries()) {
          if (!isRecord(entry)) {
            return fail(
              'INVALID_ARGUMENT',
              `第 ${index + 1} 条制作步骤格式不正确`,
            );
          }
          const instruction = readText(entry.instruction);
          if (!instruction) {
            return fail(
              'INVALID_ARGUMENT',
              `第 ${index + 1} 条制作步骤缺少 instruction`,
            );
          }
          steps.push({ instruction });
        }
        const result = await context.port.writeProductionSteps(steps);
        return ok(result, `已写 ${result.stepCount} 步（含保存/烹饪备注）`);
      }

      case 'assess': {
        const summary = await context.port.assess();
        const planResult = context.plan
          ? await context.port.assessPlan(context.plan)
          : null;
        return ok(
          planResult ? { ...summary, planAssessment: planResult } : summary,
          summarizeAssessment(summary) + summarizePlanAssessment(planResult),
        );
      }

      case 'solve_supplements': {
        const apply = args.apply !== false;
        const adjustSalt = args.adjustSalt !== false;
        const solved = await context.port.solveSupplements({
          plan: context.plan ?? null,
          apply,
          adjustSalt,
        });
        const actionDesc = solved.actions
          .filter((a) => a.op !== 'keep')
          .slice(0, 8)
          .map((a) =>
            a.op === 'remove'
              ? `移除 ${a.name}`
              : `${a.name} ${a.targetWeightG}${a.amountUnit}`,
          )
          .join('、');
        const unsolvableNote =
          solved.unsolvableGaps.length > 0
            ? `；无解项：${solved.unsolvableGaps.map((g) => `${g.label}（${g.reason}）`).join('；')}`
            : '';
        const assessSummary = solved.assessment
          ? `；${summarizeAssessment(solved.assessment)}${summarizePlanAssessment(solved.planAssessment ?? null)}`
          : `；预测状态：${solved.overallStatusAfter}`;
        return ok(
          solved,
          `${apply ? '已应用' : '试算'}补剂求解方案${actionDesc ? `：${actionDesc}` : ''}${assessSummary}${unsolvableNote}`,
        );
      }

      case 'read_launch_readiness': {
        const readiness = await context.port.readLaunchReadiness({
          hideTraceNutrition: (context.designStage ?? 'FOOD') === 'FOOD',
        });
        return ok(readiness, summarizeReadiness(readiness));
      }

      case 'finish': {
        const summary = readText(args.summary) ?? '设计完成';
        const readiness = await context.port.readLaunchReadiness({
          hideTraceNutrition: (context.designStage ?? 'FOOD') === 'FOOD',
        });
        return ok(
          { summary, readiness },
          `设计完成：${summary}；${summarizeReadiness(readiness)}`,
        );
      }

      case 'write_copy': {
        const sellingPoint = readText(args.sellingPoint);
        const changed = await context.port.writeCopy({
          name: readText(args.name),
          sellingPoint,
          description: readText(args.description),
        });
        const ignoredSellingPointNote =
          context.port.designMode === 'ORDER' && sellingPoint
            ? '；订单设计不写一句话卖点，已忽略'
            : '';
        return ok(
          changed,
          (changed.length === 0
            ? '没有需要写的内容'
            : `已写：${changed.join('、')}`) + ignoredSellingPointNote,
        );
      }

      case 'ask': {
        const payload = normalizeAskArgs(args);
        if (!payload) {
          return fail(
            'INVALID_ARGUMENT',
            'ask 必须提供至少一个有效的 question（或 questions 数组）',
          );
        }
        context.onAsk(payload);
        const summary =
          payload.questions.length > 1
            ? `已向用户发起 ${payload.questions.length} 个待确认问题：${payload.questions.map((q) => q.question).join('；')}`
            : `已向用户提问：${payload.question}`;
        return ok(payload, summary);
      }

      case 'kb_catalog':
      case 'kb_find':
      case 'kb_read': {
        const outcome = await executeKnowledgeTool(
          context.knowledge,
          name,
          args,
        );
        if (!outcome.ok) {
          return fail(outcome.error.code, outcome.error.message);
        }
        return ok(outcome.data, summarizeKnowledgeOutcome(name, outcome));
      }

      case 'academic_web_search': {
        const query = readText(args.query);
        if (!query) {
          return fail('INVALID_ARGUMENT', 'query 不能为空');
        }
        if (!context.academicSearch) {
          return fail('TOOL_UNAVAILABLE', '当前未启用学术联网检索服务');
        }
        const limit =
          typeof args.limit === 'number' && Number.isFinite(args.limit)
            ? args.limit
            : undefined;
        const result = await context.academicSearch.search({ query, limit });
        const summary =
          result.results.length > 0
            ? `学术检索命中 ${result.results.length} 条可信文献（已过滤 ${result.filteredOutCount} 条非学术来源）：${result.results
                .map((hit) => `[${hit.sourceLabel}] ${hit.title} (${hit.url})`)
                .join('；')}`
            : `未检索到可信学术文献（已过滤 ${result.filteredOutCount} 条非学术来源），建议改用英文兽医专业关键词重试或仅使用营养知识与人工确认。`;
        return ok(result, summary);
      }

      case 'academic_web_read': {
        const url = readText(args.url);
        if (!url) {
          return fail('INVALID_ARGUMENT', 'url 不能为空');
        }
        if (!context.academicSearch) {
          return fail('TOOL_UNAVAILABLE', '当前未启用学术联网阅读服务');
        }
        const maxChars =
          typeof args.maxChars === 'number' && Number.isFinite(args.maxChars)
            ? args.maxChars
            : undefined;
        const sectionIndex =
          typeof args.sectionIndex === 'number' &&
          Number.isFinite(args.sectionIndex) &&
          args.sectionIndex >= 0
            ? Math.floor(args.sectionIndex)
            : undefined;
        const rawResult = await context.academicSearch.read({
          url,
          maxChars,
          sectionIndex,
        });
        if (rawResult.readStatus === 'FAILED') {
          return fail(
            'TOOL_FAILED',
            rawResult.note ||
              `无法读取该学术文献内容（${rawResult.url}），请换用其他文献链接`,
          );
        }
        // 双重兜底：严禁单次 academic_web_read 超过 12,000 字撑爆会话消息表
        const cappedContent =
          rawResult.content.length > 12_000
            ? rawResult.content.slice(0, 12_000)
            : rawResult.content;
        const result =
          cappedContent.length !== rawResult.content.length
            ? { ...rawResult, content: cappedContent, truncated: true }
            : rawResult;

        return ok(result, summarizeAcademicRead(result, sectionIndex));
      }

      default:
        return fail('UNKNOWN_TOOL', `没有这个工具：${name}`);
    }
  } catch (error) {
    if (error instanceof AgentToolError) {
      return fail(error.code, error.message);
    }
    return fail('TOOL_FAILED', (error as Error).message || '工具执行失败');
  }
}

function parseOps(
  raw: unknown[],
): { ok: true; ops: RecipeEditOp[] } | { ok: false; message: string } {
  const ops: RecipeEditOp[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      return { ok: false, message: 'ops 里的每一项必须是对象' };
    }
    const op = entry.op;
    if (op === 'add') {
      const nutritionFoodId = readText(entry.nutritionFoodId);
      const weightG = Number(entry.weightG);
      if (!nutritionFoodId || !Number.isFinite(weightG) || weightG <= 0) {
        return { ok: false, message: 'add 需要 nutritionFoodId 和 weightG' };
      }
      const supplementTargets = parseSupplementTargets(
        entry.supplementTargets,
      );
      if (!supplementTargets.ok) return supplementTargets;
      ops.push({
        op: 'add',
        nutritionFoodId,
        ingredientId: readText(entry.ingredientId),
        weightG,
        ...(supplementTargets.targets
          ? { supplementTargets: supplementTargets.targets }
          : {}),
      });
      continue;
    }
    if (op === 'update_item') {
      const itemId = readText(entry.itemId);
      if (!itemId) return { ok: false, message: 'update_item 需要 itemId' };
      const weightG =
        entry.weightG === undefined || entry.weightG === null
          ? undefined
          : Number(entry.weightG);
      if (
        weightG !== undefined &&
        (!Number.isFinite(weightG) || weightG < 0)
      ) {
        return { ok: false, message: 'update_item 的 weightG 必须是非负数字' };
      }
      const supplementTargets = parseSupplementTargets(
        entry.supplementTargets,
      );
      if (!supplementTargets.ok) return supplementTargets;
      ops.push({
        op: 'update_item',
        itemId,
        ...(readText(entry.nutritionFoodId)
          ? { nutritionFoodId: readText(entry.nutritionFoodId)! }
          : {}),
        ...(weightG !== undefined ? { weightG } : {}),
        ...(supplementTargets.targets
          ? { supplementTargets: supplementTargets.targets }
          : {}),
      });
      continue;
    }
    if (op === 'set_weight') {
      const itemId = readText(entry.itemId);
      const weightG = Number(entry.weightG);
      if (!itemId || !Number.isFinite(weightG) || weightG <= 0) {
        return { ok: false, message: 'set_weight 需要 itemId 和 weightG' };
      }
      ops.push({ op: 'set_weight', itemId, weightG });
      continue;
    }
    if (op === 'remove') {
      const itemId = readText(entry.itemId);
      if (!itemId) return { ok: false, message: 'remove 需要 itemId' };
      ops.push({ op: 'remove', itemId });
      continue;
    }
    if (op === 'replace') {
      const itemId = readText(entry.itemId);
      const nutritionFoodId = readText(entry.nutritionFoodId);
      if (!itemId || !nutritionFoodId) {
        return { ok: false, message: 'replace 需要 itemId 和 nutritionFoodId' };
      }
      const weightG =
        entry.weightG === undefined || entry.weightG === null
          ? undefined
          : Number(entry.weightG);
      if (
        weightG !== undefined &&
        (!Number.isFinite(weightG) || weightG <= 0)
      ) {
        return { ok: false, message: 'replace 的 weightG 必须大于 0' };
      }
      ops.push({
        op: 'replace',
        itemId,
        nutritionFoodId,
        ingredientId: readText(entry.ingredientId),
        ...(weightG !== undefined ? { weightG } : {}),
      });
      continue;
    }
    return { ok: false, message: `不认识的 op：${String(op)}` };
  }
  return { ok: true, ops };
}

function summarizeMacroPreview(summary: MacroPreviewSummary): string {
  const moisturePct = summary.macros.moisture?.asFedPercent;
  const omegaRatio = summary.keyRatios?.omega6Omega3Ratio;
  const caPRatio = summary.keyRatios?.calciumPhosphorusRatio;
  const macroList = [
    ...(moisturePct != null ? [`水分=${moisturePct.toFixed(1)}%`] : []),
    `粗蛋白=${summary.macros.crudeProtein.dryMatterPercent ?? '—'}%DM`,
    `脂肪=${summary.macros.fat.dryMatterPercent ?? '—'}%DM`,
    `纤维=${summary.macros.fiber.dryMatterPercent ?? '—'}%DM`,
    `碳水=${summary.macros.carbohydrate.dryMatterPercent ?? '—'}%DM`,
    ...(caPRatio != null ? [`钙磷比=${caPRatio.toFixed(2)}:1`] : []),
    ...(omegaRatio != null ? [`Omega-6:Omega-3=${omegaRatio.toFixed(2)}:1`] : []),
  ];
  const macroParts = macroList.join('，');
  const gaps = summary.macroTargets.filter(
    (entry) => entry.status === 'DEFICIENT' || entry.status === 'EXCESS',
  );
  const gapText =
    gaps.length > 0
      ? `；宏量未达标：${gaps
          .map((g) => `${g.label}(${g.status})`)
          .join('、')}`
      : '；宏量均已达标';
  const dmText =
    summary.dryMatterG != null ? `，干物质 ${summary.dryMatterG.toFixed(1)}g` : '';
  const densityParts: string[] = [];
  if (summary.energyDensityKcalPerKg != null) {
    densityParts.push(
      `每公斤配方 ${Math.round(summary.energyDensityKcalPerKg)} kcal/kg`,
    );
  }
  if (summary.dryMatterEnergyDensityKcalPerKg != null) {
    densityParts.push(
      `每公斤干物质 ${Math.round(summary.dryMatterEnergyDensityKcalPerKg)} kcal/kg DM`,
    );
  }
  const densityText =
    densityParts.length > 0 ? `（${densityParts.join('，')}）` : '';
  return `宏量试算 ${summary.batch.itemCount} 项 / ${summary.totalWeightG}g${dmText}，热量 ${summary.energyKcal ?? '—'} kcal${densityText}：${macroParts}${gapText}`;
}

function summarizeReadiness(readiness: DraftLaunchReadiness): string {
  const blockers = readiness.blockers.length;
  const warnings = readiness.warnings.length;
  const firstBlockers = readiness.blockers
    .slice(0, 3)
    .map((blocker) => blocker.message)
    .join('；');
  return `${readiness.ready ? '可交付' : '还有阻断'}：阻断 ${blockers} 项、提醒 ${warnings} 项${
    firstBlockers ? `；${firstBlockers}` : ''
  }`;
}

function summarizeTaxonomy(result: unknown): string {
  const value = result as {
    kinds?: Array<{ name: string; nodeCount: number; seriesCount: number }>;
    kind?: { name: string };
    total?: number;
    node?: { path: string };
    series?: unknown[];
  };
  if (value.kinds) {
    const totalSeries = value.kinds.reduce(
      (sum, kind) => sum + kind.seriesCount,
      0,
    );
    return `${value.kinds.length} 个分类，共挂 ${totalSeries} 道：${value.kinds
      .map(
        (kind) => `${kind.name} ${kind.nodeCount} 节点/${kind.seriesCount} 道`,
      )
      .join('；')}`;
  }
  if ((value as { matches?: unknown[] }).matches) {
    const matches = (value as { matches: Array<{ path: string }> }).matches;
    return `命中 ${matches.length} 个节点，请确认是哪一个：${matches
      .map((item) => item.path)
      .join('、')}`;
  }
  if (value.node) {
    return `${value.node.path}：共 ${value.total ?? 0} 道，返回 ${value.series?.length ?? 0} 道`;
  }
  if (value.kind) {
    return `${value.kind.name}：${value.total ?? 0} 个节点`;
  }
  return '分类信息';
}

function summarizeDraft(summary: {
  name: string;
  itemCount: number;
  totalWeightG: number;
  scenario: string;
  lastAssessment: {
    isCompliant: boolean;
    stale: boolean;
    gaps?: Array<{ label: string }>;
  } | null;
  panelMetrics?: {
    totalWeightG: number;
    totalEnergyKcal: number | null;
    dryMatterG: number | null;
    moisturePercent: number | null;
    energyDensityKcalPerKg: number | null;
    dryMatterEnergyDensityKcalPerKg: number | null;
    macros: {
      crudeProtein: { dryMatterPercent: number | null };
      crudeFat: { dryMatterPercent: number | null };
      carbohydrate: { dryMatterPercent: number | null };
      fiber: { dryMatterPercent: number | null };
    };
    ratios: {
      calciumPhosphorusRatio: number | null;
      omega6Omega3Ratio: number | null;
    };
  };
}): string {
  const stored = summary.lastAssessment;
  const assessment = stored
    ? stored.stale
      ? '上次评估已过期'
      : stored.isCompliant
        ? '上次评估达标'
        : `上次评估未达标${stored.gaps?.length ? `（缺口 ${stored.gaps.length} 项，见 lastAssessment.gaps）` : ''}`
    : '还没评估过';
  const pm = summary.panelMetrics;
  const weightLabel =
    pm && pm.totalWeightG > 0
      ? `有效总重 ${Number(pm.totalWeightG.toFixed(2))}g`
      : `共 ${Math.round(summary.totalWeightG)}g`;
  const base = `${summary.name || '未命名'}：${summary.scenario}，${summary.itemCount} 项原料、${weightLabel}；${assessment}`;
  if (!pm) return base;
  const segments: string[] = [];
  if (pm.energyDensityKcalPerKg != null) {
    segments.push(
      `每公斤配方 ${Math.round(pm.energyDensityKcalPerKg)} kcal/kg`,
    );
  }
  if (pm.dryMatterEnergyDensityKcalPerKg != null) {
    segments.push(
      `每公斤干物质 ${Math.round(pm.dryMatterEnergyDensityKcalPerKg)} kcal/kg DM`,
    );
  }
  if (pm.totalEnergyKcal != null) {
    segments.push(`总热量 ${pm.totalEnergyKcal.toFixed(1)} kcal`);
  }
  if (pm.dryMatterG != null) {
    segments.push(`干物质 ${pm.dryMatterG.toFixed(1)}g`);
  }
  if (pm.moisturePercent != null) {
    segments.push(`水分 ${pm.moisturePercent.toFixed(1)}%`);
  }
  if (pm.macros.crudeProtein.dryMatterPercent != null) {
    segments.push(
      `粗蛋白 ${pm.macros.crudeProtein.dryMatterPercent.toFixed(1)}%DM`,
    );
  }
  if (pm.macros.crudeFat.dryMatterPercent != null) {
    segments.push(`脂肪 ${pm.macros.crudeFat.dryMatterPercent.toFixed(1)}%DM`);
  }
  if (pm.macros.carbohydrate.dryMatterPercent != null) {
    segments.push(
      `碳水 ${pm.macros.carbohydrate.dryMatterPercent.toFixed(1)}%DM`,
    );
  }
  if (pm.macros.fiber.dryMatterPercent != null) {
    segments.push(`纤维 ${pm.macros.fiber.dryMatterPercent.toFixed(1)}%DM`);
  }
  if (pm.ratios.calciumPhosphorusRatio != null) {
    segments.push(`钙磷比 ${pm.ratios.calciumPhosphorusRatio.toFixed(2)}:1`);
  }
  if (pm.ratios.omega6Omega3Ratio != null) {
    segments.push(`Ω6:Ω3 ${pm.ratios.omega6Omega3Ratio.toFixed(2)}:1`);
  }
  return segments.length > 0
    ? `${base}；当前面板实算：${segments.join('、')}`
    : base;
}

function summarizeAssessment(summary: {
  isCompliant: boolean;
  counts: { deficient: number; excess: number; missingData: number };
  gaps: Array<{
    label: string;
    value: number | null;
    min: number | null;
    max: number | null;
    unit: string;
    deficit?: number | null;
    doseGuidance?: string;
  }>;
  missingData?: Array<{
    label: string;
    missingItemCount: number;
    totalItemCount: number;
  }>;
  allergens: string[];
  warnings?: Array<{ allergen: string; kind: 'ALLERGY' | 'AVOID' }>;
  panelMetrics?: {
    totalWeightG: number;
    dryMatterG: number | null;
    moisturePercent: number | null;
    energyDensityKcalPerKg: number | null;
    dryMatterEnergyDensityKcalPerKg: number | null;
    macros: {
      crudeProtein: { dryMatterPercent: number | null };
      crudeFat: { dryMatterPercent: number | null };
      carbohydrate: { dryMatterPercent: number | null };
      fiber: { dryMatterPercent: number | null };
    };
    ratios: {
      calciumPhosphorusRatio: number | null;
      omega6Omega3Ratio: number | null;
    };
  };
  recipeItemsSnapshot?: Array<{ name: string; weightG: number }>;
}): string {
  const parts = [
    summary.isCompliant ? '达标' : '未达标',
    `缺 ${summary.counts.deficient} 项 / 超 ${summary.counts.excess} 项 / 缺数据 ${summary.counts.missingData} 项`,
  ];
  if (summary.gaps.length > 0) {
    parts.push(
      `主要缺口：${summary.gaps
        .map((gap) => {
          const unit = gap.unit ? ` ${gap.unit}` : '';
          const actual = gap.value == null ? '未知' : `${gap.value}${unit}`;
          const target =
            gap.min == null && gap.max == null
              ? ''
              : `（目标 ${gap.min ?? '?'}–${gap.max ?? '?'}${unit}）`;
          const deficit =
            gap.deficit == null ? '' : `，还差 ${gap.deficit}${unit}`;
          const dose = gap.doseGuidance ? `；${gap.doseGuidance}` : '';
          return `${gap.label} ${actual}${target}${deficit}${dose}`;
        })
        .join('、')}`,
    );
  }
  if (summary.missingData && summary.missingData.length > 0) {
    parts.push(
      `缺数据：${summary.missingData
        .map(
          (item) =>
            `${item.label}（${item.missingItemCount}/${item.totalItemCount} 原料无数据）`,
        )
        .join('、')}`,
    );
  }
  if (summary.warnings && summary.warnings.length > 0) {
    const allergyHits = [
      ...new Set(
        summary.warnings
          .filter((warning) => warning.kind !== 'AVOID')
          .map((warning) => warning.allergen),
      ),
    ];
    const avoidHits = [
      ...new Set(
        summary.warnings
          .filter((warning) => warning.kind === 'AVOID')
          .map((warning) => warning.allergen),
      ),
    ];
    if (allergyHits.length > 0) {
      parts.push(`⚠ 命中过敏原：${allergyHits.join('、')}`);
    }
    if (avoidHits.length > 0) {
      parts.push(`⚠ 触及本单忌口：${avoidHits.join('、')}`);
    }
  } else if (summary.allergens.length > 0) {
    parts.push(`⚠ 命中过敏原：${summary.allergens.join('、')}`);
  }
  if (summary.panelMetrics) {
    const pm = summary.panelMetrics;
    const panelSegments: string[] = [];
    if (pm.totalWeightG > 0) {
      panelSegments.push(`总重 ${Number(pm.totalWeightG.toFixed(1))}g`);
    }
    if (pm.dryMatterG != null) {
      panelSegments.push(`干物质 ${pm.dryMatterG.toFixed(1)}g`);
    }
    if (pm.moisturePercent != null) {
      panelSegments.push(`水分 ${pm.moisturePercent.toFixed(1)}%`);
    }
    if (pm.energyDensityKcalPerKg != null) {
      panelSegments.push(`每公斤配方 ${Math.round(pm.energyDensityKcalPerKg)} kcal/kg`);
    }
    if (pm.dryMatterEnergyDensityKcalPerKg != null) {
      panelSegments.push(`每公斤干物质 ${Math.round(pm.dryMatterEnergyDensityKcalPerKg)} kcal/kg DM`);
    }
    if (pm.macros.crudeProtein.dryMatterPercent != null) {
      panelSegments.push(`粗蛋白 ${pm.macros.crudeProtein.dryMatterPercent.toFixed(1)}%DM`);
    }
    if (pm.macros.crudeFat.dryMatterPercent != null) {
      panelSegments.push(`粗脂肪 ${pm.macros.crudeFat.dryMatterPercent.toFixed(1)}%DM`);
    }
    if (pm.macros.carbohydrate.dryMatterPercent != null) {
      panelSegments.push(`净碳水 ${pm.macros.carbohydrate.dryMatterPercent.toFixed(1)}%DM`);
    }
    if (pm.macros.fiber.dryMatterPercent != null) {
      panelSegments.push(`膳食纤维 ${pm.macros.fiber.dryMatterPercent.toFixed(1)}%DM`);
    }
    if (pm.ratios.calciumPhosphorusRatio != null) {
      panelSegments.push(`钙磷比 ${pm.ratios.calciumPhosphorusRatio.toFixed(2)}:1`);
    }
    if (pm.ratios.omega6Omega3Ratio != null) {
      panelSegments.push(`Omega-6:Omega-3 ${pm.ratios.omega6Omega3Ratio.toFixed(2)}:1`);
    }
    if (panelSegments.length > 0) {
      parts.push(`整方面板指标：${panelSegments.join('、')}`);
    }
  }
  if (summary.recipeItemsSnapshot && summary.recipeItemsSnapshot.length > 0) {
    const itemsText = summary.recipeItemsSnapshot
      .map((it) => `${it.name} ${Number(Number(it.weightG).toFixed(4))}g`)
      .join('、');
    parts.push(`当前在方原料（${summary.recipeItemsSnapshot.length}项）：${itemsText}`);
  }
  return parts.join('；');
}

function summarizePlanAssessment(
  planResult:
    | {
        assessment: unknown;
        unsupported: Array<{ key: string; reason: string }>;
      }
    | null
    | undefined,
): string {
  if (!planResult) return '';
  const planAssessment = planResult.assessment as {
    isCompliant?: boolean;
    summary?: { isCompliant?: boolean };
  } | null;
  if (!planAssessment) {
    return '；方案专属评估：无引擎可自动计算的约束';
  }
  const compliant =
    planAssessment.isCompliant ?? planAssessment.summary?.isCompliant;
  const unsupported =
    planResult.unsupported.length > 0
      ? `（${planResult.unsupported.length} 条方案约束需 Agent/人工判断）`
      : '';
  return `；方案专属评估：${compliant ? '通过' : '未通过'}${unsupported}`;
}

function formatAcademicSourceChannel(channel?: string): string {
  switch (channel) {
    case 'pmc_efetch':
      return 'PMC 官方接口';
    case 'europepmc_xml':
      return 'Europe PMC 官方接口';
    case 'pubmed_efetch':
      return 'PubMed 官方接口';
    case 'europepmc_search':
      return 'Europe PMC 公开索引';
    case 'openalex_abstract':
      return 'OpenAlex 公开索引';
    case 'open_pdf':
      return '开放 PDF';
    case 'html_article':
      return '学术网页';
    case 'xml_article':
      return '学术 XML';
    default:
      return channel || '学术通道';
  }
}

function summarizeAcademicRead(
  result: AcademicReadResult,
  sectionIndex?: number,
): string {
  const channelLabel = formatAcademicSourceChannel(result.sourceChannel);
  const charCount = result.content.length.toLocaleString('en-US');
  const sectionCount = result.sections?.length ?? 0;
  const resolvedSuffix =
    result.resolvedUrl && result.resolvedUrl !== result.url
      ? `（开放副本：${result.resolvedUrl}）`
      : '';

  if (result.readStatus === 'ABSTRACT_ONLY') {
    const reason = result.note || `${channelLabel}无开放全文`;
    return `已读取正式摘要（${reason}，返回 ${charCount} 字）：《${result.title}》${resolvedSuffix}`;
  }

  const sectionPart =
    typeof sectionIndex === 'number'
      ? `第 ${sectionIndex} 节`
      : sectionCount > 0
        ? `${sectionCount} 节`
        : '';
  const detailParts = [
    channelLabel,
    sectionPart,
    `返回 ${charCount} 字`,
    result.truncated ? '已按核心节精炼截断，可用 sectionIndex 续读' : '',
  ].filter(Boolean);

  return `已读取完整正文（${detailParts.join('，')}）：《${result.title}》${resolvedSuffix}`;
}

function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseSupplementTargets(
  value: unknown,
):
  | { ok: true; targets?: RecipeSupplementTargetInput[] }
  | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true };
  if (!Array.isArray(value)) {
    return { ok: false, message: 'supplementTargets 必须是数组' };
  }
  const targets: RecipeSupplementTargetInput[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) {
      return {
        ok: false,
        message: `supplementTargets[${index}] 格式不正确`,
      };
    }
    const fieldPath = readText(entry.fieldPath);
    if (!fieldPath) {
      return {
        ok: false,
        message: `supplementTargets[${index}] 缺少 fieldPath`,
      };
    }
    const unit = readText(entry.unit);
    targets.push({ fieldPath, ...(unit ? { unit } : {}) });
  }
  return targets.length > 0 ? { ok: true, targets } : { ok: true };
}
