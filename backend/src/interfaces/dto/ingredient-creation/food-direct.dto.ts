import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import type { CommitProcurementSkuInput } from '../../../application/ingredient-creation/commit-procurement-sku';
import type {
  IngredientDraft,
  ProfileDraft,
} from '../../../application/ingredient-creation/ingredient-creation.types';
import type { PreparationState } from '../../../domain/ingredient-creation/preparation-state';

export class DirectSearchCandidatesDto {
  @IsOptional()
  @IsIn(['ranked', 'raw', 'library'])
  mode?: 'ranked' | 'raw' | 'library';

  /** mode = 'ranked' 时必填 */
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  nameEn?: string;

  @IsOptional()
  @IsIn(['RAW', 'COOKED'])
  state?: PreparationState;

  /** mode = 'library' 时必填（如 USDA / CFCT / TFDA / CNF / NZFCD / MEXT / KO_RDA） */
  @IsOptional()
  @IsString()
  library?: string;

  /** mode = 'raw' 为 { term, language }[]；mode = 'library' 为 string[] */
  @IsOptional()
  @IsArray()
  terms?: unknown[];

  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;
}

export class DirectSearchOnlineDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  nameEn?: string;

  @IsOptional()
  @IsIn(['RAW', 'COOKED'])
  state?: PreparationState;
}

export class DirectMergeFoodDto {
  @IsString()
  @IsNotEmpty()
  primarySourceRecordId!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supplementalSourceRecordIds?: string[];

  @IsOptional()
  @IsIn(['RAW', 'COOKED'])
  preparationState?: PreparationState;

  @IsOptional()
  @IsArray()
  resolutions?: Array<{ fieldPath: string; sourceRecordId: string }>;

  @IsOptional()
  @IsString()
  notes?: string;
}

export class DirectProcurementSkuDraftDto {
  @IsString()
  @IsNotEmpty()
  imageUrl!: string;

  @IsOptional()
  @IsIn(['G', 'ML', 'PCS'])
  baseUnit?: 'G' | 'ML' | 'PCS';
}

export class DirectValidateFoodDto {
  @IsObject()
  ingredient!: IngredientDraft;

  @IsArray()
  profiles!: ProfileDraft[];

  @IsInt()
  @Min(0)
  primaryProfileIndex!: number;

  @IsObject()
  procurementSku!: CommitProcurementSkuInput;

  @IsOptional()
  @IsIn(['MEAT_ORGAN', 'STARCHY_VEGETABLE', 'OTHER'])
  coverageCategory?: 'MEAT_ORGAN' | 'STARCHY_VEGETABLE' | 'OTHER';

  @IsOptional()
  @IsArray()
  exceptions?: Array<{
    code: string;
    reason: string;
    approvedBy?: string;
    approvedAt?: string;
  }>;
}

export class DirectCommitFoodDto extends DirectValidateFoodDto {
  @IsBoolean()
  reportAcknowledged!: boolean;

  @IsOptional()
  @IsIn(['EXTERNAL_AGENT', 'MANUAL_FORM'])
  source?: 'EXTERNAL_AGENT' | 'MANUAL_FORM';
}
