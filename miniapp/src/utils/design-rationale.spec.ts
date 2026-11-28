import { describe, expect, it } from 'vitest';
import { splitDesignRationale } from './design-rationale';

/**
 * 交付页「设计思路」分段（2026-11-29）
 *
 * 后端存的是一段纯文本，顾客端按**空行**分段；没有空行的老内容
 * 退回按单换行分。库里的换行可能是 Windows 的 `\r\n`，统一先归一化。
 */
describe('splitDesignRationale', () => {
  it('按空行分段，去掉首尾空白', () => {
    expect(splitDesignRationale(' 第一段 \n\n 第二段 ')).toEqual(['第一段', '第二段']);
  });

  it('没有空行时按单换行分', () => {
    expect(splitDesignRationale('第一段\n第二段')).toEqual(['第一段', '第二段']);
  });

  it('CRLF 换行也能正确分段', () => {
    expect(splitDesignRationale('第一段\r\n\r\n第二段')).toEqual(['第一段', '第二段']);
    expect(splitDesignRationale('第一段\r\n第二段')).toEqual(['第一段', '第二段']);
  });

  it('空值 / 纯空白返回空数组', () => {
    expect(splitDesignRationale('')).toEqual([]);
    expect(splitDesignRationale(' \n\n ')).toEqual([]);
    expect(splitDesignRationale(null)).toEqual([]);
    expect(splitDesignRationale(undefined)).toEqual([]);
  });
});
