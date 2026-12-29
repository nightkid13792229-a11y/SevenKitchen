import {
  extractAvoidTerms,
  itemMatchesAvoidTerm,
} from '../../../src/domain/recipe-designer/avoid-terms';

describe('extractAvoidTerms', () => {
  it('extracts the avoid list from a custom order note', () => {
    const terms = extractAvoidTerms([
      '不吃发物，牛、羊、鸡、鸡蛋不吃，低敏抗炎优先。',
    ]);

    expect(terms).toEqual(expect.arrayContaining(['牛', '羊', '鸡', '蛋']));
  });

  it('extracts terms from a medical treatment note without treating the recommended foods as avoid', () => {
    const terms = extractAvoidTerms([
      '不吃牛羊鸡肉和鸡蛋，多吃兔、猪里脊、鱼肉',
    ]);

    expect(terms).toEqual(expect.arrayContaining(['牛', '羊', '鸡', '蛋']));
    expect(terms).not.toContain('兔');
    expect(terms).not.toContain('猪');
    expect(terms).not.toContain('鱼');
  });

  it('ignores a purely positive recommendation', () => {
    expect(extractAvoidTerms(['多吃兔、猪里脊、鱼肉'])).toEqual([]);
  });

  it('keeps the negative part when a clause mixes both', () => {
    const terms = extractAvoidTerms(['不吃鸡但可以吃鱼']);
    expect(terms).toContain('鸡');
    expect(terms).not.toContain('鱼');
  });

  it('flags eggshell powder conservatively for both egg and chicken (Scheme B) while keeping methionine safe', () => {
    expect(itemMatchesAvoidTerm('鸡蛋壳粉', '蛋')).toBe(true);
    expect(itemMatchesAvoidTerm('鸡蛋壳粉', '鸡')).toBe(true);
    expect(itemMatchesAvoidTerm('蛋壳粉', '鸡')).toBe(true);
    expect(itemMatchesAvoidTerm('蛋氨酸锌', '蛋')).toBe(false);
    expect(itemMatchesAvoidTerm('蛋氨酸锌', '鸡')).toBe(false);
    expect(itemMatchesAvoidTerm('牛油果', '牛')).toBe(false);
    expect(itemMatchesAvoidTerm('鸡毛菜', '鸡')).toBe(false);
  });

  it('still flags real chicken liver and whole egg', () => {
    expect(itemMatchesAvoidTerm('鸡肝', '鸡')).toBe(true);
    expect(itemMatchesAvoidTerm('鸡蛋', '蛋')).toBe(true);
  });

  it('does not treat taurine as beef', () => {
    expect(extractAvoidTerms(['不吃牛磺酸'])).not.toContain('牛');
  });

  it('does not treat protein as egg', () => {
    expect(extractAvoidTerms(['不吃高蛋白'])).not.toContain('蛋');
  });

  it('does not treat emulsification as dairy', () => {
    expect(extractAvoidTerms(['不吃乳化剂'])).not.toContain('乳');
  });

  it('does not treat milk as beef', () => {
    const terms = extractAvoidTerms(['不喝牛奶']);
    expect(terms).not.toContain('牛');
    expect(terms).toContain('奶');
  });

  it('still finds beef when both beef and milk are mentioned', () => {
    const terms = extractAvoidTerms(['牛肉和牛奶都不吃']);
    expect(terms).toContain('牛');
    expect(terms).toContain('奶');
  });

  it('H-1 修复：方案 B 单向生效——仅写“对鸡蛋过敏/不吃鸡蛋”只抽蛋，不反向误伤鸡肉', () => {
    const eggOnly = extractAvoidTerms(['对鸡蛋过敏', '不吃鸡蛋']);
    expect(eggOnly).toContain('蛋');
    expect(eggOnly).not.toContain('鸡');
    expect(eggOnly.some((t) => itemMatchesAvoidTerm('鸡胸', t))).toBe(false);
    expect(eggOnly.some((t) => itemMatchesAvoidTerm('鸡蛋壳粉', t))).toBe(true);

    const chickenAvoid = extractAvoidTerms(['吃鸡肉会拉稀']);
    expect(chickenAvoid).toContain('鸡');
    expect(chickenAvoid.some((t) => itemMatchesAvoidTerm('鸡胸', t))).toBe(true);
    expect(chickenAvoid.some((t) => itemMatchesAvoidTerm('鸡蛋壳粉', t))).toBe(true);
  });

  it('returns an empty list for blank input', () => {
    expect(extractAvoidTerms([null, '', '   '])).toEqual([]);
  });
});
