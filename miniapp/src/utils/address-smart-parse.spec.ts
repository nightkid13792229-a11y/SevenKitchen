import { describe, expect, it } from 'vitest'
import {
  formatAddressRegionText,
  formatCopyAddressText,
  formatPhoneDisplay,
  isValidMainlandPhone,
  normalizePhoneInput,
  parseSmartAddress,
  sortAddressesDefaultFirst,
} from './address-smart-parse'

describe('address-smart-parse（方案一：本地智能地址识别）', () => {
  it('能准确拆分标准整段地址（姓名 + 手机 + 直辖市 + 详细地址）', () => {
    const res = parseSmartAddress(
      '陈小满 13800138000 上海市浦东新区张杨路88号滨江花苑3栋502室',
    )
    expect(res.recipientName).toBe('陈小满')
    expect(res.phone).toBe('13800138000')
    expect(res.province).toBe('上海市')
    expect(res.city).toBe('上海市')
    expect(res.district).toBe('浦东新区')
    expect(res.detail).toBe('张杨路88号滨江花苑3栋502室')
    expect(res.missingFields).toEqual([])
  })

  it('能准确拆分多行带「详细地址：」标签与横杠手机号，且不残留“详细 ”脏字', () => {
    const res = parseSmartAddress(
      '收件人：林女士\n手机：139-1234-5678\n详细地址：浙江省杭州市西湖区文三路259号昌地火炬大厦2号楼801',
    )
    expect(res.recipientName).toBe('林女士')
    expect(res.phone).toBe('13912345678')
    expect(res.province).toBe('浙江省')
    expect(res.city).toBe('杭州市')
    expect(res.district).toBe('西湖区')
    expect(res.detail).toBe('文三路259号昌地火炬大厦2号楼801')
    expect(res.missingFields).toEqual([])
  })

  it('能处理顺序打乱（地址在前、电话和姓名在后）与带空格手机号', () => {
    const res = parseSmartAddress(
      '广东省深圳市南山区深南大道9966号威盛科技大厦15楼 136 8888 9999 周先生',
    )
    expect(res.recipientName).toBe('周先生')
    expect(res.phone).toBe('13688889999')
    expect(res.province).toBe('广东省')
    expect(res.city).toBe('深圳市')
    expect(res.district).toBe('南山区')
    expect(res.detail).toBe('深南大道9966号威盛科技大厦15楼')
    expect(res.missingFields).toEqual([])
  })

  it('能过滤聊天口语和物流嘱咐，且不误删收件地址里的合法「前台」', () => {
    const chat = parseSmartAddress(
      '麻烦寄到这个地址哈：北京市朝阳区建国路88号SOHO现代城A座1203 李女士 +86 13911112222 放快递柜就行 谢谢啦',
    )
    expect(chat.recipientName).toBe('李女士')
    expect(chat.phone).toBe('13911112222')
    expect(chat.province).toBe('北京市')
    expect(chat.city).toBe('北京市')
    expect(chat.district).toBe('朝阳区')
    expect(chat.detail).toBe('建国路88号SOHO现代城A座1203')

    const office = parseSmartAddress(
      '王女士 13800138000 上海市静安区南京西路1266号恒隆广场1期20楼前台',
    )
    expect(office.province).toBe('上海市')
    expect(office.district).toBe('静安区')
    expect(office.detail).toBe('南京西路1266号恒隆广场1期20楼前台')
  })

  it('含省/市名的方位路名（北京西路/北京东路/北京南路/南京西路）不会污染省市区', () => {
    const shWest = parseSmartAddress('吴先生 13800138000 上海市静安区北京西路800号')
    expect([shWest.province, shWest.city, shWest.district]).toEqual(['上海市', '上海市', '静安区'])
    expect(shWest.detail).toBe('北京西路800号')

    const gzSouth = parseSmartAddress('吴先生 13800138000 广东省广州市越秀区北京南路100号')
    expect([gzSouth.province, gzSouth.city, gzSouth.district]).toEqual(['广东省', '广州市', '越秀区'])
    expect(gzSouth.detail).toBe('北京南路100号')

    const njWest = parseSmartAddress('吴先生 13800138000 静安区南京西路1266号')
    expect([njWest.province, njWest.city, njWest.district]).toEqual(['上海市', '上海市', '静安区'])
    expect(njWest.detail).toBe('南京西路1266号')
  })

  it('不误杀真实行政区（西安新城区、洛阳老城区、吉林船营区、沈阳沈北新区、苏州工业园区）', () => {
    const xa = parseSmartAddress('赵女士 13800138000 陕西省西安市新城区解放路100号')
    expect([xa.province, xa.city, xa.district]).toEqual(['陕西省', '西安市', '新城区'])

    const ly = parseSmartAddress('钱先生 13800138000 河南省洛阳市老城区中州东路100号')
    expect([ly.province, ly.city, ly.district]).toEqual(['河南省', '洛阳市', '老城区'])

    const jl = parseSmartAddress('孙女士 13800138000 吉林市船营区解放大路1号')
    expect([jl.province, jl.city, jl.district]).toEqual(['吉林省', '吉林市', '船营区'])

    const sy = parseSmartAddress('周先生 13800138000 辽宁省沈阳市沈北新区道义南大街1号')
    expect([sy.province, sy.city, sy.district]).toEqual(['辽宁省', '沈阳市', '沈北新区'])

    const sz = parseSmartAddress('李女士 13800138000 江苏省苏州市苏州工业园区星海街1号')
    expect([sz.province, sz.city, sz.district]).toEqual(['江苏省', '苏州市', '苏州工业园区'])
    expect(sz.detail).toBe('星海街1号')
  })

  it('11+ 位订单号不干扰真正的 11 位手机号识别', () => {
    const res = parseSmartAddress(
      '订单号13800138000123 张先生 13912345678 上海市徐汇区漕溪北路1号',
    )
    expect(res.phone).toBe('13912345678')
    expect(res.recipientName).toBe('张先生')
    expect(res.district).toBe('徐汇区')
  })

  it('支持无区地级市（东莞/中山）识别街道或镇为第三级区划', () => {
    const dg = parseSmartAddress('陈先生 13800138000 广东省东莞市南城街道鸿福路100号')
    expect([dg.province, dg.city, dg.district]).toEqual(['广东省', '东莞市', '南城街道'])
    expect(dg.detail).toBe('鸿福路100号')

    const zs = parseSmartAddress('林女士 13800138000 广东省中山市东区街道中山四路1号')
    expect([zs.province, zs.city, zs.district]).toEqual(['广东省', '中山市', '东区街道'])
  })

  it('不会把「天津市河北区」误判为河北省，也不会把「南京东路」误判为南京市', () => {
    const tj = parseSmartAddress('孙女士 13512345678 天津市河北区中山路108号2栋301')
    expect(tj.province).toBe('天津市')
    expect(tj.city).toBe('天津市')
    expect(tj.district).toBe('河北区')
    expect(tj.detail).toBe('中山路108号2栋301')

    const sh = parseSmartAddress('钱先生 13512345678 上海市黄浦区南京东路800号9楼')
    expect(sh.province).toBe('上海市')
    expect(sh.city).toBe('上海市')
    expect(sh.district).toBe('黄浦区')
    expect(sh.detail).toBe('南京东路800号9楼')
  })

  it('原文完全缺少省市区时，不误把「小区」当行政区，并在 missingFields 提示补齐 region', () => {
    const res = parseSmartAddress('王小狗 13700001234 陆家嘴锦绣小区6栋1201')
    expect(res.recipientName).toBe('王小狗')
    expect(res.phone).toBe('13700001234')
    expect(res.province).toBe('')
    expect(res.city).toBe('')
    expect(res.district).toBe('')
    expect(res.detail).toBe('陆家嘴锦绣小区6栋1201')
    expect(res.missingFields).toContain('region')
  })

  it('能处理完全无空格粘连文本、空输入、少数民族姓名与英文姓名', () => {
    const empty = parseSmartAddress('   ')
    expect(empty.recognizedFields).toEqual([])
    expect(empty.missingFields).toEqual(['recipientName', 'phone', 'region', 'detail'])

    const a = parseSmartAddress('陈小满13800138000上海市徐汇区漕溪北路333号1801室')
    expect(a.recipientName).toBe('陈小满')
    expect(a.phone).toBe('13800138000')
    expect(a.detail).toBe('漕溪北路333号1801室')

    const b = parseSmartAddress('上海市徐汇区漕溪北路333号1801室陈小满13800138000')
    expect(b.recipientName).toBe('陈小满')
    expect(b.phone).toBe('13800138000')
    expect(b.detail).toBe('漕溪北路333号1801室')

    const uyghur = parseSmartAddress('买买提·阿不都 １３９００１３９０００ 新疆乌鲁木齐市天山区解放北路66号')
    expect(uyghur.recipientName).toBe('买买提·阿不都')
    expect(uyghur.phone).toBe('13900139000')
    expect(uyghur.province).toBe('新疆维吾尔自治区')

    const en = parseSmartAddress('收货人：Alice Chen\n13800138000 上海市静安区愚园路100号')
    expect(en.recipientName).toBe('Alice Chen')
    expect(en.detail).toBe('愚园路100号')

    const nameRoad = parseSmartAddress('陈路 13800138000 江苏苏州昆山市前进中路100号')
    expect(nameRoad.recipientName).toBe('陈路')
    expect(nameRoad.district).toBe('昆山市')
  })

  it('辅助函数：手机号清理/分段、直辖市去重展示、复制拼接、默认地址置顶', () => {
    expect(normalizePhoneInput('+86 138-0013-8000')).toBe('13800138000')
    expect(isValidMainlandPhone('138 0013 8000')).toBe(true)
    expect(isValidMainlandPhone('12345')).toBe(false)
    expect(formatPhoneDisplay('13800138000')).toBe('138 0013 8000')
    expect(
      formatAddressRegionText({ province: '上海市', city: '上海市', district: '浦东新区' }),
    ).toBe('上海市 浦东新区')
    expect(
      formatAddressRegionText({ province: '浙江省', city: '杭州市', district: '西湖区' }),
    ).toBe('浙江省 杭州市 西湖区')
    expect(
      formatCopyAddressText({
        recipientName: '陈小满',
        phone: '138-0013-8000',
        region: { province: '上海市', city: '上海市', district: '浦东新区' },
        detail: '张杨路88号',
      }),
    ).toBe('陈小满 13800138000 上海市 浦东新区 张杨路88号')

    const sorted = sortAddressesDefaultFirst([
      { id: '1', isDefault: false },
      { id: '2', isDefault: true },
      { id: '3', isDefault: false },
    ])
    expect(sorted.map((x) => x.id)).toEqual(['2', '1', '3'])
  })
})
