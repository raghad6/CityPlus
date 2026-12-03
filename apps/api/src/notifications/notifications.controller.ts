import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles, TenantId } from '../common/decorators';
import { NotificationsService } from './notifications.service';

/** The signed-in municipality user's own notifications. */
@Controller('notifications')
@Roles('ADMIN', 'STAFF')
export class NotificationsController {
  constructor(private notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @TenantId() tenantId: string, @Query('unread') unread?: string) {
    return this.notifications.list(tenantId, user.id, unread === '1' || unread === 'true');
  }

  @Get('count')
  count(@CurrentUser() user: AuthUser, @TenantId() tenantId: string) {
    return this.notifications.unreadCount(tenantId, user.id);
  }

  @Post('read-all')
  readAll(@CurrentUser() user: AuthUser, @TenantId() tenantId: string) {
    return this.notifications.markAllRead(tenantId, user.id);
  }

  @Post(':id/read')
  read(@CurrentUser() user: AuthUser, @TenantId() tenantId: string, @Param('id') id: string) {
    return this.notifications.markRead(tenantId, user.id, id);
  }
}
