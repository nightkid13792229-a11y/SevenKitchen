import { Module } from '@nestjs/common';
import { LabelController } from './label.controller';
import { SupplementLabelService } from './supplement-label.service';
import { IngredientLabelService } from './ingredient-label.service';
import { LabelV10Service } from './label-v10.service';

@Module({
  controllers: [LabelController],
  // 补剂标签、库房原料找货标签（40×60mm）与鲜食标签（70×100mm）共用字体资源。
  providers: [SupplementLabelService, IngredientLabelService, LabelV10Service],
  exports: [SupplementLabelService, IngredientLabelService, LabelV10Service],
})
export class LabelModule {}
