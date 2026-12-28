import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { TimelineService } from "./timeline.service";
import { CreateTimelineEventDto } from "./dto/create-timeline-event.dto";
import { UpdateTimelineEventDto } from "./dto/update-timeline-event.dto";
import { QueryTimelineDto } from "./dto/query-timeline.dto";
import { Viewer } from "../auth/read-scopes";

@UseGuards(JwtAuthGuard, RolesGuard)
@WriteArea("dailyWork")
@Controller("timeline")
export class TimelineController {
  constructor(private readonly timelineService: TimelineService) {}

  @Get()
  findAll(@Query() query: QueryTimelineDto, @CurrentUser() user: Viewer) {
    return this.timelineService.findAll(query, user);
  }

  @Post()
  create(@Body() dto: CreateTimelineEventDto, @CurrentUser() user: Viewer) {
    return this.timelineService.create(dto, user.userId, user);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateTimelineEventDto, @CurrentUser() user: Viewer) {
    return this.timelineService.update(id, dto, user);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param("id") id: string, @CurrentUser() user: Viewer) {
    return this.timelineService.remove(id, user);
  }
}
