/**
 * Shipping Fee Service
 * Domain service for calculating shipping fees based on address region and weight
 * Based on 07_Core_Architecture.md Section 3.5 and 04_Domain_Model_and_Algorithms.md Section 3.8
 */

import { ValidationError } from '../common/errors';

export interface ShippingFeeInput {
  region?: {
    province: string;
    city: string;
    district: string;
  };
  totalWeightG: number;
  /**
   * 拆包后的逐箱包裹毛重（g）。
   * 存在多个包裹时，每个包裹独立计 1 次首重 + 本箱连续实重续重（无按箱重复增值费）。
   */
  parcelWeightsG?: number[];
  shippingTemplateId?: string | null;
}

export interface ShippingTemplate {
  id: string;
  name: string;
  baseWeightKg: number;
  baseFee: number;
  stepWeightKg: number;
  stepFee: number;
  vasFeePerOrder: number;
  isActive: boolean;
}

export interface ShippingFeeResult {
  amountShipping: number;
  templateId: string;
  ruleAppliedDescription: string;
}

/**
 * Shipping Fee Service
 * Stateless domain service for calculating shipping fees
 */
export class ShippingFeeService {
  /**
   * Calculate shipping fee based on address region and total weight
   * Implements algorithm from 07_Core_Architecture.md Section 3.5
   *
   * Formula:
   * - Base fee + VAS fee per order
   * - If weight > base_weight_kg, add step fees for each step_weight_kg increment
   */
  calculateShippingFee(
    input: ShippingFeeInput,
    template: ShippingTemplate,
  ): ShippingFeeResult {
    // Validate template is active
    if (!template.isActive) {
      throw new ValidationError(
        `Shipping template ${template.id} is not active`,
      );
    }

    // Multi-parcel path: charge one first-weight per foam box parcel + continuous extra weight
    if (Array.isArray(input.parcelWeightsG) && input.parcelWeightsG.length > 1) {
      return this.calculateParcelizedShippingFee(input.parcelWeightsG, template);
    }

    const effectiveWeightG =
      Array.isArray(input.parcelWeightsG) && input.parcelWeightsG.length === 1
        ? input.parcelWeightsG[0]!
        : input.totalWeightG;

    // Validate weight
    if (effectiveWeightG < 0) {
      throw new ValidationError('Total weight must be non-negative');
    }

    // Convert grams to kilograms
    const totalWeightKg = effectiveWeightG / 1000.0;

    // Start with base fee and VAS fee
    let shippingFee = template.baseFee + template.vasFeePerOrder;

    // Calculate additional fees for weight exceeding base weight
    if (totalWeightKg > template.baseWeightKg) {
      const extraWeight = totalWeightKg - template.baseWeightKg;
      // Calculate continuous weight fee (no rounding, charge for actual weight)
      const stepFeePerKg = template.stepFee / template.stepWeightKg;
      shippingFee += extraWeight * stepFeePerKg;
    }

    // Build description
    const ruleAppliedDescription = this.buildRuleDescription(
      template,
      totalWeightKg,
      shippingFee,
    );

    return {
      amountShipping: Number(shippingFee.toFixed(2)), // Round to 2 decimal places
      templateId: template.id,
      ruleAppliedDescription,
    };
  }

  /**
   * 按实际冷链箱包裹逐箱计算运费：
   * - 每箱计 1 次首重（baseFee）+ 本箱超首重连续实重续重；
   * - 固定增值服务费（vasFeePerOrder，现网为 0）按整单最多计 1 次，不按箱翻倍。
   */
  calculateParcelizedShippingFee(
    parcelWeightsG: number[],
    template: ShippingTemplate,
  ): ShippingFeeResult {
    if (!template.isActive) {
      throw new ValidationError(
        `Shipping template ${template.id} is not active`,
      );
    }
    if (!Array.isArray(parcelWeightsG) || parcelWeightsG.length === 0) {
      throw new ValidationError('Parcel weights must be non-empty');
    }

    const stepFeePerKg = template.stepFee / template.stepWeightKg;
    let totalFee = template.vasFeePerOrder;
    const parcelDescriptions: string[] = [];

    for (let i = 0; i < parcelWeightsG.length; i += 1) {
      const wG = parcelWeightsG[i]!;
      if (!Number.isFinite(wG) || wG < 0) {
        throw new ValidationError('Parcel weight must be non-negative');
      }
      const wKg = wG / 1000.0;
      let parcelFee = template.baseFee;
      if (wKg > template.baseWeightKg) {
        const extraKg = wKg - template.baseWeightKg;
        parcelFee += extraKg * stepFeePerKg;
        parcelDescriptions.push(
          `第${i + 1}箱(${wKg.toFixed(3)}kg): 首重${template.baseFee}元+续重${extraKg.toFixed(3)}kg(${(extraKg * stepFeePerKg).toFixed(2)}元)`,
        );
      } else {
        parcelDescriptions.push(
          `第${i + 1}箱(${wKg.toFixed(3)}kg): 首重${template.baseFee}元`,
        );
      }
      totalFee += parcelFee;
    }

    const roundedFee = Number(totalFee.toFixed(2));
    const vasSuffix =
      template.vasFeePerOrder > 0
        ? ` + 增值服务费${template.vasFeePerOrder}元`
        : '';
    return {
      amountShipping: roundedFee,
      templateId: template.id,
      ruleAppliedDescription: `${template.name}(共${parcelWeightsG.length}箱): ${parcelDescriptions.join('；')}${vasSuffix} = ${roundedFee}元`,
    };
  }

  /**
   * Build human-readable description of the shipping fee rule applied
   */
  private buildRuleDescription(
    template: ShippingTemplate,
    weightKg: number,
    finalFee: number,
  ): string {
    const baseAndVas = template.baseFee + template.vasFeePerOrder;
    if (weightKg <= template.baseWeightKg) {
      return `${template.name}: 首重${template.baseWeightKg}kg内 ${template.baseFee}元 + 增值服务费${template.vasFeePerOrder}元 = ${baseAndVas}元`;
    }

    const extraWeight = weightKg - template.baseWeightKg;
    const stepFeePerKg = template.stepFee / template.stepWeightKg;
    const stepFeeTotal = extraWeight * stepFeePerKg;

    return `${template.name}: 首重${template.baseWeightKg}kg内 ${template.baseFee}元 + 续重${extraWeight.toFixed(3)}kg (${stepFeeTotal.toFixed(2)}元) + 增值服务费${template.vasFeePerOrder}元 = ${finalFee}元`;
  }
}
