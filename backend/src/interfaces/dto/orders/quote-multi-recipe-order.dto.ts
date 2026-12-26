import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class QuoteMultiRecipePackagePlanItemDto {
  @ApiProperty({ example: 100 })
  @IsNumber()
  @Min(1)
  packageSpecG!: number;

  @ApiProperty({ example: 10 })
  @IsNumber()
  @Min(1)
  packageCount!: number;
}

export class QuoteMultiRecipeOrderItemDto {
  @ApiProperty({ example: 'recipe-uuid' })
  @IsString()
  recipeId!: string;

  @ApiPropertyOptional({ example: 15, nullable: true })
  @IsOptional()
  @IsNumber()
  cycleDays?: number | null;

  @ApiProperty({ example: 1500 })
  @IsNumber()
  @Min(0)
  quantityG!: number;

  @ApiProperty({ example: 15 })
  @IsNumber()
  @Min(1)
  packageCount!: number;

  @ApiProperty({ example: 100 })
  @IsNumber()
  @Min(1)
  packageSpecG!: number;

  @ApiPropertyOptional({ type: [QuoteMultiRecipePackagePlanItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuoteMultiRecipePackagePlanItemDto)
  packagePlan?: QuoteMultiRecipePackagePlanItemDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useBaselineEnergy?: boolean;
}

export class QuoteMultiRecipeOrderDto {
  @ApiProperty({ example: 'dog-uuid' })
  @IsString()
  dogId!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  addressId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  useBaselineEnergy?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  repurchaseOrderId?: string;

  @ApiProperty({ type: [QuoteMultiRecipeOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => QuoteMultiRecipeOrderItemDto)
  items!: QuoteMultiRecipeOrderItemDto[];
}
