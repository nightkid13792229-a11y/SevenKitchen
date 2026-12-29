/**
 * Filter Options Response DTO
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class FilterOptionDto {
  @ApiProperty({ example: 'PUPPY' })
  value!: string;

  @ApiProperty({ example: '幼犬' })
  label!: string;

  @ApiProperty({ example: 12 })
  count!: number;

  @ApiPropertyOptional({ example: 'parent-tag-id', nullable: true })
  parentId?: string | null;
}

export class IngredientItemDto {
  @ApiProperty({ example: ['uuid-of-chicken', 'uuid-of-chicken-v2'], type: [String] })
  ids!: string[];

  @ApiProperty({ example: '鸡肉' })
  name!: string;
}

export class IngredientGroupDto {
  @ApiProperty({ example: '禽肉类及制品' })
  category!: string;

  @ApiProperty({ type: [IngredientItemDto] })
  ingredients!: IngredientItemDto[];
}

export class ProteinFilterOptionDto {
  @ApiProperty({ example: 'meat:鸭肉' })
  value!: string;

  @ApiProperty({ example: '鸭肉' })
  label!: string;

  @ApiProperty({ enum: ['meat', 'seafood'], example: 'meat' })
  group!: 'meat' | 'seafood';

  @ApiProperty({ example: 3 })
  count!: number;
}

export class AvoidFoodItemOptionDto {
  @ApiProperty({ example: '山药' })
  name!: string;

  @ApiProperty({ type: [String], example: ['uuid-1'] })
  ingredientIds!: string[];

  @ApiProperty({ example: 2 })
  count!: number;

  @ApiProperty({ type: [String], example: ['tag-uuid'] })
  tagIds!: string[];
}

export class AvoidSpeciesOptionDto {
  @ApiProperty({ example: 'tag-uuid' })
  tagId!: string;

  @ApiProperty({ example: '牛肉(含内脏)' })
  label!: string;

  @ApiProperty({ example: '牛肉' })
  rawLabel!: string;

  @ApiProperty({ example: 7 })
  count!: number;
}

export class AvoidGroupOptionDto {
  @ApiProperty({ example: 'group-tag-uuid' })
  tagId!: string;

  @ApiProperty({ example: '内脏' })
  label!: string;

  @ApiProperty({ example: '内脏' })
  rawLabel!: string;

  @ApiProperty({ example: 14 })
  count!: number;

  @ApiProperty({ example: false })
  disabled!: boolean;

  @ApiProperty({ type: [AvoidSpeciesOptionDto] })
  species!: AvoidSpeciesOptionDto[];

  @ApiProperty({ type: [AvoidFoodItemOptionDto] })
  items!: AvoidFoodItemOptionDto[];
}

export class FilterOptionsDto {
  @ApiProperty({
    type: [FilterOptionDto],
    description: 'Available life stages',
  })
  lifeStages!: FilterOptionDto[];

  @ApiProperty({
    type: [FilterOptionDto],
    description: 'Available health tags',
  })
  healthTags!: FilterOptionDto[];

  @ApiProperty({
    type: [FilterOptionDto],
    description: 'Available ingredient tags',
  })
  ingredientTags!: FilterOptionDto[];

  @ApiProperty({
    type: [IngredientGroupDto],
    description: 'Ingredients grouped by CFCT classification',
  })
  ingredientGroups!: IngredientGroupDto[];

  @ApiProperty({
    type: [FilterOptionDto],
    description: 'Main protein options (series taxonomy), counted by series',
  })
  mainProtein!: FilterOptionDto[];

  @ApiProperty({
    type: [ProteinFilterOptionDto],
    description: 'Meat & seafood options (contains meat/seafood), counted by series',
  })
  proteinOptions!: ProteinFilterOptionDto[];

  @ApiProperty({
    type: [FilterOptionDto],
    description: 'Need options (易消化/适口性优先/低脂/挑食友好/单一蛋白), counted by series',
  })
  needs!: FilterOptionDto[];

  @ApiProperty({
    type: [FilterOptionDto],
    description: 'Food ingredient tags to avoid, counted by series; parent tag rolls up children',
  })
  avoid!: FilterOptionDto[];

  @ApiProperty({
    type: [AvoidGroupOptionDto],
    description: 'Dual-layer avoid groups (group + species + individual food items), counted by series',
  })
  avoidGroups!: AvoidGroupOptionDto[];

  @ApiProperty({ example: 17, description: 'Total public recipe series count' })
  total!: number;
}
