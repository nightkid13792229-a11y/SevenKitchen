<template>
  <view class="guide-page">
    <view class="guide-list">
      <view
        v-for="item in GUIDE_TOPICS"
        :key="item.key"
        :id="`guide-section-${item.key}`"
        class="guide-card"
      >
        <view class="guide-card__head" @tap="toggleTopic(item.key)">
          <text class="guide-card__title">{{ item.title }}</text>
          <text class="guide-card__toggle">{{ openKey === item.key ? '收起' : '展开' }}</text>
        </view>
        <view v-if="openKey === item.key" class="guide-card__body">
          <text
            v-for="(para, idx) in item.paragraphs"
            :key="idx"
            class="guide-card__para"
          >{{ para }}</text>
        </view>
      </view>
    </view>

    <view class="guide-foot">
      <text class="guide-foot__text">以上内容供日常家庭护理参考，如有疾病症状请以执业兽医诊断为准。</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, nextTick } from 'vue'
import { onLoad, onReady } from '@dcloudio/uni-app'
import { scrollPageToSelector } from '../../utils/page-scroll'

interface GuideTopic {
  key: 'bcs' | 'muscle' | 'weigh' | 'treats' | 'redflags'
  title: string
  paragraphs: string[]
}

const GUIDE_TOPICS: GuideTopic[] = [
  {
    key: 'bcs',
    title: '如何 30 秒摸肋骨判断胖瘦？',
    paragraphs: [
      '长毛犬毛厚、法斗或柯基天生胸腔偏宽，光看体重数字或肉眼看腰线很容易误判。临床最准的家庭判断法是双手轻抚狗狗胸侧肋骨：',
      '不用按就能明显摸到或看见肋骨突出，属于偏瘦；手掌轻放上去就能清晰摸到一根根肋骨（像轻摸自己的手背），就是理想体态；需要稍微用力按压才能摸到（像按压掌心肉垫），说明脂肪偏厚，需要开启温和控重。',
    ],
  },
  {
    key: 'muscle',
    title: '热量是怎么算出来的？为什么不能饿肚子快速减肥？',
    paragraphs: [
      '系统会结合狗狗的体态、年龄阶段、绝育状态与活动量计算每日总热量。科学减重节奏应控制在每周下降 0.5%～2.0%（老年犬护肌上限为每周 1.5%）。',
      '如果靠少喂硬饿让体重掉得太快，身体会优先分解宝贵的肌肉、拉低基础代谢，不仅伤害关节，恢复正常饭量后也极易反弹。达标后进入 90 天防反弹巩固期，就是为了帮身体把新体重稳定下来。',
      '生长期超重幼犬正处骨骼发育关键期，系统不会压减正餐热量，而是采用“正餐随生长足量供应 + 暂停额外零食”，让体态随着长个子自然恢复匀称。',
    ],
  },
  {
    key: 'weigh',
    title: '在家怎么给狗狗称重最准？（抱称相减法）',
    paragraphs: [
      '喝水、进食或排便前后，狗狗体重单日波动 3%～5% 非常常见。建议固定每周同一天早上排便后、早饭前，使用同一台秤记录。',
      '中小型犬如果不肯乖乖站秤，可采用“抱称相减法”：先由家长抱着狗狗站上家用人体秤记下数字 A，再放下狗狗自己站上去记下数字 B，用 A 减去 B 就是最准确的净重。',
    ],
  },
  {
    key: 'treats',
    title: '控重期狗狗总讨食怎么办？低卡垫肚子清单',
    paragraphs: [
      '鲜食含水量约 70%，同等热量下体积接近干狗粮的 3 倍，天然饱腹感更强。如果狗狗在控重期仍想吃零食，务必把全天所有零食（含训练奖励、洁齿磨牙棒、喂药裹的奶酪）总热量控制在每日总需求的 10% 以内。',
      '1 根小号磨牙棒约 55 千卡，对中小型犬往往就占满甚至超出了全天零食额度，建议掰半或隔天喂。嘴馋时可优先用少量清水煮熟的西蓝花、黄瓜片或去皮胡萝卜块垫肚子（切忌喂食葡萄、洋葱、巧克力与木糖醇）。',
    ],
  },
  {
    key: 'redflags',
    title: '哪些发胖或消瘦必须先看兽医？',
    paragraphs: [
      '以下情况可能与健康问题相关，请勿自行节食或盲目加餐，建议先带狗狗去医院排查：',
      '1. 食量没有增加却突然发胖，或四肢变细、唯独肚子明显鼓胀（需警惕腹水或内分泌问题）；',
      '2. 伴随明显嗜睡、怕冷、不爱动或身体两侧对称掉毛（需排查甲状腺功能减退）；',
      '3. 近期体重无故持续下降、食欲明显变差，或反复呕吐、软便腹泻；',
      '4. 处于怀孕或哺乳期的母犬需优先保障营养，严禁减重。',
    ],
  },
]

const openKey = ref<GuideTopic['key'] | ''>('bcs')
const initialDeepLinkSection = ref<GuideTopic['key'] | ''>('')

onLoad((options: any) => {
  const sec = String(options?.section || '').trim() as GuideTopic['key']
  if (GUIDE_TOPICS.some((t) => t.key === sec)) {
    openKey.value = sec
    initialDeepLinkSection.value = sec
  } else {
    openKey.value = 'bcs'
    initialDeepLinkSection.value = ''
  }
})

onReady(() => {
  const target = initialDeepLinkSection.value
  if (target && target !== 'bcs') {
    void nextTick(() => {
      setTimeout(() => {
        scrollPageToSelector(`#guide-section-${target}`, 260)
      }, 120)
    })
  }
})

function toggleTopic(key: GuideTopic['key']) {
  openKey.value = openKey.value === key ? '' : key
}
</script>

<style scoped lang="scss">
.guide-page {
  min-height: 100vh;
  background: #f4f5f2;
  padding: 28rpx 28rpx calc(64rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.guide-list {
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}

.guide-card {
  background: #ffffff;
  border-radius: 32rpx;
  border: 1rpx solid rgba(30, 58, 47, 0.06);
  box-shadow: 0 4rpx 20rpx rgba(20, 34, 26, 0.03);
  overflow: hidden;
}

.guide-card__head {
  padding: 32rpx 32rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20rpx;
}

.guide-card__title {
  flex: 1;
  font-size: 28rpx;
  font-weight: 700;
  line-height: 1.45;
  color: #18201b;
}

.guide-card__toggle {
  font-size: 24rpx;
  font-weight: 500;
  color: #8c948a;
  flex-shrink: 0;
}

.guide-card__body {
  padding: 0 32rpx 34rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}

.guide-card__para {
  font-size: 25rpx;
  line-height: 1.7;
  color: #5c645b;
}

.guide-foot {
  margin-top: 36rpx;
  padding: 0 16rpx;
  text-align: center;
}

.guide-foot__text {
  font-size: 22rpx;
  line-height: 1.6;
  color: #9ba298;
}
</style>
