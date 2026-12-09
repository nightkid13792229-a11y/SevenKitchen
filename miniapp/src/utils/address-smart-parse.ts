/**
 * 小程序地址管理公共工具（方案一：纯本地智能识别与格式化）
 *
 * 特点：
 * - 零网络请求、零三方费用、顾客隐私不出设备
 * - 输出的省/市/区严格对齐微信小程序 <picker mode="region"> 与后端 AddressRegion 约定
 */

export interface AddressRegionLike {
  province?: string
  city?: string
  district?: string
}

export interface SmartParseAddressResult {
  recipientName: string
  phone: string
  province: string
  city: string
  district: string
  detail: string
  recognizedFields: Array<'recipientName' | 'phone' | 'region' | 'detail'>
  missingFields: Array<'recipientName' | 'phone' | 'region' | 'detail'>
}

interface ProvinceEntry {
  full: string
  aliases: string[]
  isMunicipality?: boolean
}

const PROVINCES: ProvinceEntry[] = [
  { full: '北京市', aliases: ['北京市', '北京'], isMunicipality: true },
  { full: '上海市', aliases: ['上海市', '上海'], isMunicipality: true },
  { full: '天津市', aliases: ['天津市', '天津'], isMunicipality: true },
  { full: '重庆市', aliases: ['重庆市', '重庆'], isMunicipality: true },
  { full: '河北省', aliases: ['河北省', '河北'] },
  { full: '山西省', aliases: ['山西省', '山西'] },
  { full: '辽宁省', aliases: ['辽宁省', '辽宁'] },
  { full: '吉林省', aliases: ['吉林省', '吉林'] },
  { full: '黑龙江省', aliases: ['黑龙江省', '黑龙江'] },
  { full: '江苏省', aliases: ['江苏省', '江苏'] },
  { full: '浙江省', aliases: ['浙江省', '浙江'] },
  { full: '安徽省', aliases: ['安徽省', '安徽'] },
  { full: '福建省', aliases: ['福建省', '福建'] },
  { full: '江西省', aliases: ['江西省', '江西'] },
  { full: '山东省', aliases: ['山东省', '山东'] },
  { full: '河南省', aliases: ['河南省', '河南'] },
  { full: '湖北省', aliases: ['湖北省', '湖北'] },
  { full: '湖南省', aliases: ['湖南省', '湖南'] },
  { full: '广东省', aliases: ['广东省', '广东'] },
  { full: '海南省', aliases: ['海南省', '海南'] },
  { full: '四川省', aliases: ['四川省', '四川'] },
  { full: '贵州省', aliases: ['贵州省', '贵州'] },
  { full: '云南省', aliases: ['云南省', '云南'] },
  { full: '陕西省', aliases: ['陕西省', '陕西'] },
  { full: '甘肃省', aliases: ['甘肃省', '甘肃'] },
  { full: '青海省', aliases: ['青海省', '青海'] },
  { full: '台湾省', aliases: ['台湾省', '台湾'] },
  { full: '内蒙古自治区', aliases: ['内蒙古自治区', '内蒙古'] },
  { full: '广西壮族自治区', aliases: ['广西壮族自治区', '广西省', '广西'] },
  { full: '西藏自治区', aliases: ['西藏自治区', '西藏'] },
  { full: '宁夏回族自治区', aliases: ['宁夏回族自治区', '宁夏'] },
  { full: '新疆维吾尔自治区', aliases: ['新疆维吾尔自治区', '新疆'] },
  { full: '香港特别行政区', aliases: ['香港特别行政区', '香港'], isMunicipality: true },
  { full: '澳门特别行政区', aliases: ['澳门特别行政区', '澳门'], isMunicipality: true },
]

/**
 * 直辖市下辖区县表：即使用户漏写省市（如只写“浦东新区xxx”），也能反推出完整省市。
 */
const MUNICIPALITY_DISTRICTS: Record<string, string[]> = {
  北京市: [
    '东城区', '西城区', '朝阳区', '丰台区', '石景山区', '海淀区', '门头沟区',
    '房山区', '通州区', '顺义区', '昌平区', '大兴区', '怀柔区', '平谷区',
    '密云区', '延庆区',
  ],
  上海市: [
    '黄浦区', '徐汇区', '长宁区', '静安区', '普陀区', '虹口区', '杨浦区',
    '闵行区', '宝山区', '嘉定区', '浦东新区', '金山区', '松江区', '青浦区',
    '奉贤区', '崇明区',
  ],
  天津市: [
    '和平区', '河东区', '河西区', '南开区', '河北区', '红桥区', '东丽区',
    '西青区', '津南区', '北辰区', '武清区', '宝坻区', '滨海新区', '宁河区',
    '静海区', '蓟州区',
  ],
  重庆市: [
    '万州区', '涪陵区', '渝中区', '大渡口区', '江北区', '沙坪坝区', '九龙坡区',
    '南岸区', '北碚区', '綦江区', '大足区', '渝北区', '巴南区', '黔江区',
    '长寿区', '江津区', '合川区', '永川区', '南川区', '璧山区', '铜梁区',
    '潼南区', '荣昌区', '开州区', '梁平区', '武隆区',
  ],
}

/**
 * 全国主要地级市/自治州 → 所属省映射，用于在未写省份时自动补全标准省份名。
 */
const PROVINCE_CITIES: Record<string, string[]> = {
  河北省: ['石家庄', '唐山', '秦皇岛', '邯郸', '邢台', '保定', '张家口', '承德', '沧州', '廊坊', '衡水'],
  山西省: ['太原', '大同', '阳泉', '长治', '晋城', '朔州', '晋中', '运城', '忻州', '临汾', '吕梁'],
  辽宁省: ['沈阳', '大连', '鞍山', '抚顺', '本溪', '丹东', '锦州', '营口', '阜新', '辽阳', '盘锦', '铁岭', '朝阳', '葫芦岛'],
  吉林省: ['长春', '吉林', '四平', '辽源', '通化', '白山', '松原', '白城', '延边朝鲜族自治州'],
  黑龙江省: ['哈尔滨', '齐齐哈尔', '鸡西', '鹤岗', '双鸭山', '大庆', '伊春', '佳木斯', '七台河', '牡丹江', '黑河', '绥化', '大兴安岭地区'],
  江苏省: ['南京', '无锡', '徐州', '常州', '苏州', '南通', '连云港', '淮安', '盐城', '扬州', '镇江', '泰州', '宿迁'],
  浙江省: ['杭州', '宁波', '温州', '嘉兴', '湖州', '绍兴', '金华', '衢州', '舟山', '台州', '丽水'],
  安徽省: ['合肥', '芜湖', '蚌埠', '淮南', '马鞍山', '淮北', '铜陵', '安庆', '黄山', '滁州', '阜阳', '宿州', '六安', '亳州', '池州', '宣城'],
  福建省: ['福州', '厦门', '莆田', '三明', '泉州', '漳州', '南平', '龙岩', '宁德'],
  江西省: ['南昌', '景德镇', '萍乡', '九江', '新余', '鹰潭', '赣州', '吉安', '宜春', '抚州', '上饶'],
  山东省: ['济南', '青岛', '淄博', '枣庄', '东营', '烟台', '潍坊', '济宁', '泰安', '威海', '日照', '临沂', '德州', '聊城', '滨州', '菏泽'],
  河南省: ['郑州', '开封', '洛阳', '平顶山', '安阳', '鹤壁', '新乡', '焦作', '濮阳', '许昌', '漯河', '三门峡', '南阳', '商丘', '信阳', '周口', '驻马店', '济源'],
  湖北省: ['武汉', '黄石', '十堰', '宜昌', '襄阳', '鄂州', '荆门', '孝感', '荆州', '黄冈', '咸宁', '随州', '恩施土家族苗族自治州'],
  湖南省: ['长沙', '株洲', '湘潭', '衡阳', '邵阳', '岳阳', '常德', '张家界', '益阳', '郴州', '永州', '怀化', '娄底', '湘西土家族苗族自治州'],
  广东省: ['广州', '韶关', '深圳', '珠海', '汕头', '佛山', '江门', '湛江', '茂名', '肇庆', '惠州', '梅州', '汕尾', '河源', '阳江', '清远', '东莞', '中山', '潮州', '揭阳', '云浮'],
  海南省: ['海口', '三亚', '三沙', '儋州', '琼海', '文昌', '万宁', '东方', '五指山'],
  四川省: ['成都', '自贡', '攀枝花', '泸州', '德阳', '绵阳', '广元', '遂宁', '内江', '乐山', '南充', '眉山', '宜宾', '广安', '达州', '雅安', '巴中', '资阳', '阿坝藏族自治州', '甘孜藏族自治州', '凉山彝族自治州'],
  贵州省: ['贵阳', '六盘水', '遵义', '安顺', '毕节', '铜仁', '黔西南布依族苗族自治州', '黔东南苗族侗族自治州', '黔南布依族苗族自治州'],
  云南省: ['昆明', '曲靖', '玉溪', '保山', '昭通', '丽江', '普洱', '临沧', '楚雄彝族自治州', '红河哈尼族彝族自治州', '文山壮族苗族自治州', '西双版纳傣族自治州', '大理白族自治州', '德宏傣族景颇族自治州', '怒江傈僳族自治州', '迪庆藏族自治州'],
  陕西省: ['西安', '铜川', '宝鸡', '咸阳', '渭南', '延安', '汉中', '榆林', '安康', '商洛'],
  甘肃省: ['兰州', '嘉峪关', '金昌', '白银', '天水', '武威', '张掖', '平凉', '酒泉', '庆阳', '定西', '陇南', '临夏回族自治州', '甘南藏族自治州'],
  青海省: ['西宁', '海东', '海北藏族自治州', '黄南藏族自治州', '海南藏族自治州', '果洛藏族自治州', '玉树藏族自治州', '海西蒙古族藏族自治州'],
  内蒙古自治区: ['呼和浩特', '包头', '乌海', '赤峰', '通辽', '鄂尔多斯', '呼伦贝尔', '巴彦淖尔', '乌兰察布', '兴安盟', '锡林郭勒盟', '阿拉善盟'],
  广西壮族自治区: ['南宁', '柳州', '桂林', '梧州', '北海', '防城港', '钦州', '贵港', '玉林', '百色', '贺州', '河池', '来宾', '崇左'],
  西藏自治区: ['拉萨', '日喀则', '昌都', '林芝', '山南', '那曲', '阿里地区'],
  宁夏回族自治区: ['银川', '石嘴山', '吴忠', '固原', '中卫'],
  新疆维吾尔自治区: ['乌鲁木齐', '克拉玛依', '吐鲁番', '哈密', '昌吉回族自治州', '博尔塔拉蒙古自治州', '巴音郭楞蒙古自治州', '阿克苏地区', '克孜勒苏柯尔克孜自治州', '喀什地区', '和田地区', '伊犁哈萨克自治州', '塔城地区', '阿勒泰地区'],
}

/** 不设市辖区的直筒子地级市（第三级为街道/镇） */
const NO_DISTRICT_CITIES = new Set(['东莞市', '中山市', '嘉峪关市', '儋州市', '三沙市', '琼海市', '文昌市', '万宁市', '东方市', '五指山市'])

/** 容易与区名/省名混淆的城市简称，未带“市”时不强行当城市 */
const REQUIRE_SUFFIX_CITIES = new Set(['朝阳', '吉林', '海南', '海南藏族自治州'])

/** 不是行政区的常见建筑/社区后缀（避免误杀西安新城区、洛阳老城区、吉林船营区、沈阳沈北新区） */
const NON_ADMIN_DISTRICT_SUFFIXES = [
  '小区', '社区', '工业区', '商业区', '住宅区', '生活区', '办公区', '校区',
  '景区', '街区', '湾区', '片区', '商区', '厂区', '港区', '库区', '病区', '院区',
]

/** 合法的特定新区/园区名称（按字数降序排列，避免短词抢先截断长词） */
const SPECIAL_ADMIN_DISTRICTS = [
  '高新技术产业开发区', '经济技术开发区', '苏州工业园区', '舟山群岛新区',
  '西海岸新区', '哈尔滨新区', '工业园区', '浦东新区', '滨海新区', '两江新区',
  '雄安新区', '天府新区', '江北新区', '赣江新区', '湘江新区', '滇中新区',
  '兰州新区', '贵安新区', '西咸新区', '金普新区', '长春新区', '福州新区',
  '南沙新区', '坪山新区', '大鹏新区', '光明新区', '龙华新区', '沈北新区',
  '高新区',
].sort((a, b) => b.length - a.length)

/** 路名/地标后缀（含方位词如北京西路、南京东路、北京南路） */
const ROAD_FOLLOW_RE = /^[东西南北中]?[路街道巷弄桥门广场园楼厦]/

/** 地址细节强特征词（避开易与人名重叠的单字，优先双字词与明确门牌字） */
const ADDRESS_DETAIL_HINT_RE =
  /(?:大道|街道|马路|小路|北路|南路|东路|西路|中路|环路|胡同|小区|花园|广场|大厦|中心|新城|家园|公馆|新村|社区|公寓|写字楼|产业园|科技园|工业园|SOHO|万科|保利|碧桂园|龙湖|融创|绿城|恒大|华润|中海|金地|招商|雅居乐|世茂|单元|号楼|幢|栋|室|座|层|弄|巷|楼下|门口|对面|附近)/i

/** 聊天口语/物流嘱咐噪音（带明确引导词或结尾口语，避免误删“恒隆广场20楼前台”） */
const CHAT_NOISE_PATTERNS: RegExp[] = [
  /(?:麻烦|请|帮忙|帮我|劳驾)?(?:寄到|发到|送到|快递到|发至|寄至)(?:这个|以下|下面)?(?:收货)?地址(?:哈|吧|呀|哦|谢谢|感谢)?[：:，,。\s]*/g,
  /(?:这是|以下是|下面是)(?:我的|新的|最新)?(?:收货|快递|邮寄)?地址(?:如下|是)?[：:，,。\s]*/g,
  /(?:放|投|存|交给|留给)(?:快递柜|丰巢|驿站|菜鸟驿站|门卫|保安室|前台|门口|门外)(?:就行|就好|即可|谢谢|哈|吧|哦)?[。！!，,\s]*/g,
  /(?:快递柜|丰巢|驿站|菜鸟驿站|门卫|保安室|前台|门口|门外)(?:就行|就好|即可)[。！!，,\s]*/g,
  /(?:送前|到前|派送前)?(?:请)?(?:提前)?(?:联系|打电话|致电)(?:我|一下)?[。！!，,\s]*/g,
  /(?:谢谢啦|谢谢您|谢谢|多谢|感谢|麻烦啦|麻烦了|辛苦啦|辛苦了|拜托啦|拜托了)[！!。，,\s]*/g,
]

interface CityLookupEntry {
  full: string
  short: string
  province: string
  requireSuffix: boolean
}

const CITY_ENTRIES: CityLookupEntry[] = (() => {
  const list: CityLookupEntry[] = []
  for (const [province, cities] of Object.entries(PROVINCE_CITIES)) {
    for (const rawCity of cities) {
      const hasAdminSuffix = /(?:市|地区|自治州|盟)$/.test(rawCity)
      const full = hasAdminSuffix ? rawCity : `${rawCity}市`
      const short = rawCity.replace(/(?:市|地区|自治州|盟)$/, '')
      list.push({
        full,
        short,
        province,
        requireSuffix: REQUIRE_SUFFIX_CITIES.has(rawCity) || REQUIRE_SUFFIX_CITIES.has(short),
      })
    }
  }
  return list.sort((a, b) => b.full.length - a.full.length)
})()

/** 全角数字/字母/标点转半角 */
function toHalfWidth(input: string): string {
  return input
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
}

/**
 * 清理手机号输入：去空格、短横线、括号、+86/86 前缀，并将全角数字转为半角。
 */
export function normalizePhoneInput(raw: string): string {
  const half = toHalfWidth(String(raw || '')).trim()
  const cleaned = half
    .replace(/^\+?86[\s-]*/, '')
    .replace(/[\s\-（）\(\)]/g, '')
  return cleaned
}

/** 校验中国大陆 11 位手机号 */
export function isValidMainlandPhone(phone: string): boolean {
  return /^1[3-9]\d{9}$/.test(normalizePhoneInput(phone))
}

/** 将 11 位手机号格式化为「138 0013 8000」便于肉眼核对 */
export function formatPhoneDisplay(phone: string): string {
  const digits = normalizePhoneInput(phone)
  if (digits.length !== 11) return String(phone || '')
  return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}`
}

/**
 * 展示省市区文本（直辖市自动合并重复的“北京市 北京市”为“北京市”，表单提交仍保留完整三段）。
 */
export function formatAddressRegionText(region?: AddressRegionLike | string | null): string {
  if (!region) return ''
  if (typeof region === 'string') return region.trim()
  const province = String(region.province || '').trim()
  const city = String(region.city || '').trim()
  const district = String(region.district || '').trim()
  const parts: string[] = []
  if (province) parts.push(province)
  if (city && city !== province) parts.push(city)
  if (district) parts.push(district)
  return parts.join(' ')
}

/** 格式化「一键复制地址」文本 */
export function formatCopyAddressText(address: {
  recipientName?: string
  phone?: string
  region?: AddressRegionLike | string | null
  regionText?: string
  detail?: string
  detailAddress?: string
}): string {
  const name = String(address.recipientName || '').trim()
  const phone = normalizePhoneInput(address.phone || '')
  const regionText = address.regionText
    ? String(address.regionText).trim()
    : formatAddressRegionText(address.region)
  const detail = String(address.detail || address.detailAddress || '').trim()
  return [name, phone, `${regionText}${detail ? ` ${detail}` : ''}`.trim()]
    .filter(Boolean)
    .join(' ')
}

/** 默认地址稳定置顶（保持其余项原相对顺序） */
export function sortAddressesDefaultFirst<T extends { isDefault?: boolean }>(list: T[]): T[] {
  if (!Array.isArray(list)) return []
  return [...list].sort((a, b) => Number(Boolean(b?.isDefault)) - Number(Boolean(a?.isDefault)))
}

/**
 * 从原文中尝试提取显式标注的收货人姓名（例如“收货人：林女士”或“收件人：Alice Chen”）。
 */
function extractLabeledName(text: string): { name: string; rest: string } {
  const labelRe =
    /(?:收货人姓名|收货人|收件人|联系人|姓名)\s*[：:]\s*([^\n\r,，;；\d]{1,24})/
  const match = text.match(labelRe)
  if (!match) return { name: '', rest: text }

  const rawVal = match[1]
    .replace(/(?:联系电话|手机号码|手机号|手机|电话|联系方式|所在地区|省市区|收货地址|详细地址|地址).*$/, '')
    .trim()

  // 英文名保留空格（如 Alice Chen），中文姓名若后面跟空格+其他字段只取前段
  let candidate = rawVal
  if (!/^[A-Za-z][.A-Za-z\s-]{1,23}$/.test(rawVal)) {
    candidate = rawVal.split(/\s+/)[0] || ''
  }

  if (candidate && candidate.length <= 20 && !ADDRESS_DETAIL_HINT_RE.test(candidate)) {
    const rest = text.replace(match[0], ' ')
    return { name: candidate, rest }
  }
  return { name: '', rest: text }
}

/**
 * 清理字段标签词（如“详细地址：”、“手机号：”）。必须先于口语噪音清理运行。
 */
function stripFieldLabels(text: string): string {
  return text.replace(
    /(?:收货人姓名|收货人|收件人|联系人|姓名|联系电话|手机号码|手机号|手机|电话|联系方式|所在地区|省市区|收货地址|详细地址|地址)\s*[：:]?/g,
    ' ',
  )
}

/**
 * 清理聊天口语噪音（如“麻烦寄到这个地址哈”、“放快递柜就行”）。
 */
function stripChatNoise(text: string): string {
  let result = text
  for (const re of CHAT_NOISE_PATTERNS) {
    result = result.replace(re, ' ')
  }
  return result
}

/**
 * 提取中国大陆 11 位手机号（兼容 +86 / 空格 / 横杠 / 全角数字，且要求前后非数字，避免误拆订单号）。
 */
function extractPhone(text: string): { phone: string; rest: string } {
  const phoneRe = /(^|[^\d])(?:\+?86[\s-]?)?(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})(?!\d)/g
  let match: RegExpExecArray | null
  while ((match = phoneRe.exec(text)) !== null) {
    const digits = match[2].replace(/[\s-]/g, '')
    if (/^1[3-9]\d{9}$/.test(digits)) {
      const prefixChar = match[1] || ''
      const start = match.index + prefixChar.length
      const fullMatchedPhoneLen = match[0].length - prefixChar.length
      const rest = `${text.slice(0, start)} , ${text.slice(start + fullMatchedPhoneLen)}`
      return { phone: digits, rest }
    }
  }
  return { phone: '', rest: text }
}

/**
 * 校验一个以「区/县/市/旗」结尾的候选行政区是否合法（避免把“小区”“东区”误拆，同时放行新城区/老城区/船营区/沈北新区）。
 */
function isValidDistrictCandidate(candidate: string): boolean {
  if (!candidate || candidate.length < 2 || candidate.length > 10) return false
  if (/[0-9a-zA-Z]/.test(candidate)) return false
  if (SPECIAL_ADMIN_DISTRICTS.includes(candidate)) return true
  if (candidate === '新区' || candidate === '园区' || candidate === '城区') return false
  for (const bad of NON_ADMIN_DISTRICT_SUFFIXES) {
    if (candidate.endsWith(bad)) return false
  }
  if (/^[东西南北中前后上下左右内外交]区$/.test(candidate)) return false
  return true
}

/**
 * 在文本中查找某关键词的合法出现位置（排除紧跟路名/地标的误匹配）。
 */
function findValidTokenIndex(
  text: string,
  token: string,
  isShortAlias: boolean,
  blockHebeiDistrict = false,
): number {
  let from = 0
  while (from < text.length) {
    const idx = text.indexOf(token, from)
    if (idx === -1) return -1
    const after = text.slice(idx + token.length)
    const blockedByRoad = isShortAlias && ROAD_FOLLOW_RE.test(after)
    const blockedByHebei =
      blockHebeiDistrict && text.slice(idx, idx + 3) === '河北区'
    if (!blockedByRoad && !blockedByHebei) {
      return idx
    }
    from = idx + token.length
  }
  return -1
}

/**
 * 从已移除手机号与标签的文本中解析省、市、区，并返回扣掉省市区后的剩余文本。
 */
function extractRegion(text: string): {
  province: string
  city: string
  district: string
  rest: string
} {
  let working = text
  let province = ''
  let city = ''
  let district = ''
  let isMunicipality = false
  let regionEndIndex = -1

  // 1) 按文本中最靠前位置匹配省份（避免固定顺序下“上海市...北京西路”被北京抢先命中）
  let bestProv: {
    entry: ProvinceEntry
    alias: string
    idx: number
    consumeLen: number
    cityOverride?: string
  } | null = null

  for (const p of PROVINCES) {
    for (const alias of p.aliases) {
      const isShort = !/(?:省|市|自治区|特别行政区)$/.test(alias)
      const idx = findValidTokenIndex(working, alias, isShort, alias === '河北')
      if (idx === -1) continue

      // 特殊处理省略省的“吉林市...”：不把“吉林”单吃掉留下孤立“市”，而是直接识别为吉林省吉林市
      let consumeLen = alias.length
      let cityOverride: string | undefined
      if (alias === '吉林' && working[idx + alias.length] === '市') {
        consumeLen = alias.length + 1
        cityOverride = '吉林市'
      }

      if (
        !bestProv ||
        idx < bestProv.idx ||
        (idx === bestProv.idx && consumeLen > bestProv.consumeLen)
      ) {
        bestProv = { entry: p, alias, idx, consumeLen, cityOverride }
      }
    }
  }

  if (bestProv) {
    province = bestProv.entry.full
    isMunicipality = Boolean(bestProv.entry.isMunicipality)
    if (isMunicipality) {
      city = bestProv.entry.full
    } else if (bestProv.cityOverride) {
      city = bestProv.cityOverride
    }
    working = `${working.slice(0, bestProv.idx)} ${working.slice(bestProv.idx + bestProv.consumeLen)}`
    regionEndIndex = bestProv.idx + 1

    // 处理直辖市重复写法，例如“上海市 上海市 浦东新区”
    if (isMunicipality) {
      const dupRe = new RegExp(`^\\s*${bestProv.entry.full}`)
      const afterSlice = working.slice(regionEndIndex)
      const dupMatch = afterSlice.match(dupRe)
      if (dupMatch) {
        working = working.slice(0, regionEndIndex) + afterSlice.slice(dupMatch[0].length)
      }
    }
  }

  // 2) 匹配地级市（非直辖市），同样按在文本中最靠前出现位置优先
  if (!isMunicipality && !city) {
    const candidates = province
      ? CITY_ENTRIES.filter((c) => c.province === province)
      : CITY_ENTRIES

    let bestCity: { entry: CityLookupEntry; token: string; idx: number } | null = null
    for (const entry of candidates) {
      const searchTokens = entry.requireSuffix ? [entry.full] : [entry.full, entry.short]
      for (const token of searchTokens) {
        const isShort = token === entry.short
        const idx = findValidTokenIndex(working, token, isShort)
        if (idx === -1) continue
        if (
          !bestCity ||
          idx < bestCity.idx ||
          (idx === bestCity.idx && token.length > bestCity.token.length)
        ) {
          bestCity = { entry, token, idx }
        }
      }
    }

    if (bestCity) {
      city = bestCity.entry.full
      if (!province) {
        province = bestCity.entry.province
      }
      working = `${working.slice(0, bestCity.idx)} ${working.slice(bestCity.idx + bestCity.token.length)}`
      regionEndIndex = bestCity.idx + 1
    }
  }

  // 3) 若还没识别出直辖市，尝试直接通过直辖市下辖区反推（如只写“浦东新区张杨路88号”或“静安区南京西路1266号”）
  if (!province && !city) {
    let bestMuniDist: { muni: string; d: string; idx: number } | null = null
    for (const [muni, districts] of Object.entries(MUNICIPALITY_DISTRICTS)) {
      for (const d of districts) {
        const idx = working.indexOf(d)
        if (idx !== -1 && (!bestMuniDist || idx < bestMuniDist.idx)) {
          bestMuniDist = { muni, d, idx }
        }
      }
    }
    if (bestMuniDist) {
      province = bestMuniDist.muni
      city = bestMuniDist.muni
      district = bestMuniDist.d
      working = `${working.slice(0, bestMuniDist.idx)} ${working.slice(bestMuniDist.idx + bestMuniDist.d.length)}`
      regionEndIndex = bestMuniDist.idx + 1
    }
  }

  // 4) 已识别出直辖市时，优先匹配该直辖市标准辖区表
  if (!district && isMunicipality && MUNICIPALITY_DISTRICTS[province]) {
    let bestDist: { d: string; idx: number } | null = null
    for (const d of MUNICIPALITY_DISTRICTS[province]) {
      const idx = working.indexOf(d)
      if (idx !== -1 && (!bestDist || idx < bestDist.idx)) {
        bestDist = { d, idx }
      }
    }
    if (bestDist) {
      district = bestDist.d
      working = `${working.slice(0, bestDist.idx)} ${working.slice(bestDist.idx + bestDist.d.length)}`
    }
  }

  // 5) 匹配特殊新区/园区（长词优先，如“苏州工业园区”先于“工业园区”）
  if (!district && (province || city)) {
    for (const special of SPECIAL_ADMIN_DISTRICTS) {
      const idx = working.indexOf(special)
      if (idx !== -1) {
        district = special
        working = `${working.slice(0, idx)} ${working.slice(idx + special.length)}`
        break
      }
    }
  }

  // 6) 通用区/县/自治县/县级市/旗匹配（直筒子市如东莞/中山额外支持“街道/镇”）
  if (!district && (province || city)) {
    const startSearch = Math.max(0, regionEndIndex)
    const slice = working.slice(startSearch)

    if (NO_DISTRICT_CITIES.has(city)) {
      const townMatch = slice.match(
        /^\s*([\u4e00-\u9fa5]{1,6}(?:街道|镇|区))/,
      )
      if (townMatch && townMatch[1].length >= 2) {
        district = townMatch[1]
        working = working.slice(0, startSearch) + slice.slice(townMatch[0].length)
      }
    }

    if (!district) {
      const distMatch = slice.match(
        /^\s*([\u4e00-\u9fa5]{1,7}(?:自治县|林区|特区|新区|区|县|市|旗))/,
      )
      if (distMatch && isValidDistrictCandidate(distMatch[1])) {
        district = distMatch[1]
        working = working.slice(0, startSearch) + slice.slice(distMatch[0].length)
      } else {
        const anywhereMatch = slice.match(
          /(?:^|[\s,，;；])([\u4e00-\u9fa5]{1,5}(?:自治县|区|县|旗))/,
        )
        if (anywhereMatch && isValidDistrictCandidate(anywhereMatch[1])) {
          const cand = anywhereMatch[1]
          const relIdx = slice.indexOf(cand)
          if (relIdx !== -1 && relIdx <= 12) {
            district = cand
            working =
              working.slice(0, startSearch + relIdx) +
              ' ' +
              slice.slice(relIdx + cand.length)
          }
        }
      }
    }
  }

  return {
    province,
    city,
    district,
    rest: working,
  }
}

/**
 * 判断一个片段是否更像收货人姓名而不是详细地址。
 */
function looksLikeRecipientName(token: string): boolean {
  const cleaned = token.trim()
  if (!cleaned) return false
  if (/\d/.test(cleaned)) return false
  if (ADDRESS_DETAIL_HINT_RE.test(cleaned)) return false

  // 中文姓名（支持 2~5 字及少数民族姓名中间点“·”，或称呼如“李女士”）
  if (/^[\u4e00-\u9fa5]{2,5}$/.test(cleaned)) return true
  if (/^[\u4e00-\u9fa5]{2,6}[·•][\u4e00-\u9fa5]{2,6}$/.test(cleaned)) return true
  if (/^[\u4e00-\u9fa5]{1,2}(?:先生|女士|小姐|妈妈|爸爸|太太|老师|同学)$/.test(cleaned)) {
    return true
  }
  // 纯英文名（如 Alice / Tom Smith）
  if (/^[A-Za-z][.A-Za-z\s-]{1,19}$/.test(cleaned) && cleaned.length <= 20) {
    return true
  }
  return false
}

/**
 * 如果姓名与详细地址没有任何空格粘在一起（如“张杨路88号3栋502室陈小满”），尝试从尾部剥离人名。
 */
function peelTrailingNameFromDetail(detail: string): { name: string; detail: string } {
  const match = detail.match(/^(.*(?:\d+|室|号|栋|幢|楼|座|单元))([\u4e00-\u9fa5]{2,4})$/)
  if (!match) return { name: '', detail }
  const tail = match[2]
  if (looksLikeRecipientName(tail)) {
    return { name: tail, detail: match[1].trim() }
  }
  return { name: '', detail }
}

/**
 * 本地智能识别并拆分一整段收货地址文字。
 */
export function parseSmartAddress(rawInput: string): SmartParseAddressResult {
  const raw = toHalfWidth(String(rawInput || '')).trim()
  if (!raw) {
    return {
      recipientName: '',
      phone: '',
      province: '',
      city: '',
      district: '',
      detail: '',
      recognizedFields: [],
      missingFields: ['recipientName', 'phone', 'region', 'detail'],
    }
  }

  // 1) 优先提取带标签的姓名（在剥离标签之前）
  const labeledName = extractLabeledName(raw)
  let recipientName = labeledName.name
  let working = labeledName.rest

  // 2) 先清理聊天口语（要求有明确引导词，不误伤“详细地址：”），再剥离字段标签
  working = stripChatNoise(working)
  working = stripFieldLabels(working)

  // 3) 提取手机号
  const phoneRes = extractPhone(working)
  const phone = phoneRes.phone
  working = phoneRes.rest

  // 4) 提取省市区
  const regionRes = extractRegion(working)
  const { province, city, district } = regionRes
  working = regionRes.rest

  // 5) 切分剩余文本，区分收货人姓名与详细地址
  const tokens = working
    .replace(/[\r\n\t]+/g, ',')
    .split(/[\s,，;；|｜\/／]+/)
    .map((item) => item.replace(/^[：:。.、\-—]+|[：:。.、\-—]+$/g, '').trim())
    .filter(Boolean)

  const detailTokens: string[] = []
  for (const token of tokens) {
    if (!recipientName && looksLikeRecipientName(token)) {
      recipientName = token
    } else {
      detailTokens.push(token)
    }
  }

  let detail = detailTokens.join(' ').trim()

  // 6) 若依然没找到姓名，但详细地址尾部粘着人名（如 “...502室陈小满”），尝试温和剥离
  if (!recipientName && detail) {
    const peeled = peelTrailingNameFromDetail(detail)
    if (peeled.name) {
      recipientName = peeled.name
      detail = peeled.detail
    }
  }

  detail = detail.replace(/\s{2,}/g, ' ').trim()

  const recognizedFields: SmartParseAddressResult['recognizedFields'] = []
  const missingFields: SmartParseAddressResult['missingFields'] = []

  if (recipientName) recognizedFields.push('recipientName')
  else missingFields.push('recipientName')

  if (phone) recognizedFields.push('phone')
  else missingFields.push('phone')

  if (province && city && district) recognizedFields.push('region')
  else missingFields.push('region')

  if (detail) recognizedFields.push('detail')
  else missingFields.push('detail')

  return {
    recipientName,
    phone,
    province,
    city,
    district,
    detail,
    recognizedFields,
    missingFields,
  }
}
