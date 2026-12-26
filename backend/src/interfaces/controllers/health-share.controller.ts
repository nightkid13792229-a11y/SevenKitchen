import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiSecurity,
  ApiHeader,
} from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { HealthShareService } from '../../application/health/health-share.service';
import { ApiResponseDto } from '../dto/common/response.dto';
import { AuthGuard, CurrentUser } from '../auth';
import type { RequestUser } from '../auth';

export class HealthShareRequestDto {
  @IsOptional()
  @IsIn(['SUMMARY', 'FILES', 'BOTH'])
  contentMode?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  sections?: string[];

  @IsOptional()
  @IsIn(['VET', 'FRIEND'])
  audienceMode?: string;

  @IsOptional()
  @IsIn(['ALL', 'YEAR_1', 'SELECTED'])
  scopeMode?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  selectedRecordIds?: string[];
}

@ApiTags('Health Share')
@Controller('api/v1/dogs')
@UsePipes(new ValidationPipe({ transform: true, whitelist: true }))
export class HealthShareController {
  constructor(private readonly shareService: HealthShareService) {}

  @Post(':dogId/health/shares')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Create a health share (snapshot + token)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        contentMode: {
          type: 'string',
          enum: ['SUMMARY', 'FILES', 'BOTH'],
        },
        audienceMode: {
          type: 'string',
          enum: ['VET', 'FRIEND'],
        },
        scopeMode: {
          type: 'string',
          enum: ['ALL', 'YEAR_1', 'SELECTED'],
        },
        selectedRecordIds: {
          type: 'array',
          items: { type: 'string' },
        },
        sections: {
          type: 'array',
          items: { type: 'string' },
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Share created successfully' })
  async createShare(
    @Param('dogId') dogId: string,
    @Body() body: HealthShareRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    const data = await this.shareService.createShare(user.customerId, dogId, {
      contentMode: body?.contentMode,
      sections: body?.sections,
      audienceMode: body?.audienceMode,
      scopeMode: body?.scopeMode,
      selectedRecordIds: body?.selectedRecordIds,
    });
    return ApiResponseDto.success(data);
  }

  @Put(':dogId/health/shares/:token')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Update an active share snapshot before sending' })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiParam({ name: 'token', description: 'Share token' })
  async updateShare(
    @Param('dogId') dogId: string,
    @Param('token') token: string,
    @Body() body: HealthShareRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    const data = await this.shareService.updateShare(
      user.customerId,
      dogId,
      token,
      {
        contentMode: body?.contentMode,
        sections: body?.sections,
        audienceMode: body?.audienceMode,
        scopeMode: body?.scopeMode,
        selectedRecordIds: body?.selectedRecordIds,
      },
    );
    return ApiResponseDto.success(data);
  }

  @Post(':dogId/health/shares/preview')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Generate an owner-only live preview for handing phone directly to vet',
  })
  @ApiSecurity('X-Customer-Id')
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  async previewShare(
    @Param('dogId') dogId: string,
    @Body() body: HealthShareRequestDto,
    @CurrentUser() user: RequestUser,
  ) {
    const data = await this.shareService.previewShare(user.customerId, dogId, {
      contentMode: body?.contentMode,
      sections: body?.sections,
      audienceMode: body?.audienceMode,
      scopeMode: body?.scopeMode,
      selectedRecordIds: body?.selectedRecordIds,
    });
    return ApiResponseDto.success(data);
  }

  @Get(':dogId/health/shares')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'List active health shares of a dog' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiResponse({ status: 200, description: 'Shares retrieved successfully' })
  async listShares(
    @Param('dogId') dogId: string,
    @CurrentUser() user: RequestUser,
  ) {
    const data = await this.shareService.listShares(user.customerId, dogId);
    return ApiResponseDto.success({ total: data.length, shares: data });
  }

  @Delete(':dogId/health/shares/:token')
  @UseGuards(AuthGuard)
  @ApiOperation({ summary: 'Stop sharing (revoke a health share)' })
  @ApiSecurity('X-Customer-Id')
  @ApiHeader({
    name: 'X-Customer-Id',
    description: 'Customer ID for authentication',
    required: true,
  })
  @ApiParam({ name: 'dogId', description: 'Dog ID' })
  @ApiParam({ name: 'token', description: 'Share token' })
  @ApiResponse({ status: 200, description: 'Share revoked successfully' })
  async revokeShare(
    @Param('dogId') dogId: string,
    @Param('token') token: string,
    @CurrentUser() user: RequestUser,
  ) {
    const data = await this.shareService.revokeShare(
      user.customerId,
      dogId,
      token,
    );
    return ApiResponseDto.success(data);
  }
}
