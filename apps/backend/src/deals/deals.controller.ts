import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { DealsService } from "./deals.service";
import { CreateDealDto } from "./dto/create-deal.dto";
import { UpdateDealDto } from "./dto/update-deal.dto";
import { MoveDealDto } from "./dto/move-deal.dto";
import { DealFiltersDto, QueryDealsDto } from "./dto/query-deals.dto";
import { Viewer } from "../auth/read-scopes";

@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("deals")
@WriteArea("deals")
@Controller("deals")
export class DealsController {
  constructor(private readonly dealsService: DealsService) {}

  @Get()
  findAll(@Query() query: QueryDealsDto, @CurrentUser() user: Viewer) {
    return this.dealsService.findPage(query, user);
  }

  @Get("summary")
  summary(@Query() filters: DealFiltersDto, @CurrentUser() user: Viewer) {
    return this.dealsService.summary(filters, user);
  }

  @Get(":id")
  findOne(@Param("id") id: string, @CurrentUser() user: Viewer) {
    return this.dealsService.findOne(id, user);
  }

  @Post()
  create(@Body() dto: CreateDealDto, @CurrentUser() user: Viewer) {
    return this.dealsService.create(dto, user.userId);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateDealDto, @CurrentUser() user: Viewer) {
    return this.dealsService.update(id, dto, user.userId, user);
  }

  @Patch(":id/move")
  move(@Param("id") id: string, @Body() dto: MoveDealDto, @CurrentUser() user: Viewer) {
    return this.dealsService.move(id, dto, user.userId, user);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string, @CurrentUser() user: Viewer) {
    return this.dealsService.remove(id, user);
  }
}
