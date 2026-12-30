import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { ICT_NOTE_KEY, mayReadIctNote, withoutIctNote } from '../request-flow/domain/ict-note';
import type { UserRole } from '../users/enums/user-role.enum';

type Viewer = { userId?: string; role: UserRole; siteId?: string | null };
type EFormRow = { requesterId: string; siteId?: string | null; formData: Record<string, unknown> };

const carriesNote = (value: unknown): value is EFormRow =>
  Boolean(value && typeof value === 'object' && (value as Partial<EFormRow>).formData?.[ICT_NOTE_KEY] !== undefined);

/**
 * These endpoints answer with the stored e-form itself. Whatever the route, ICT's note to the requester leaves the
 * server only for the requester and ICT of the site.
 */
@Injectable()
export class IctNoteInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const viewer = context.switchToHttp().getRequest().user as Viewer;
    const clean = (value: unknown): unknown =>
      carriesNote(value) && !mayReadIctNote(viewer, value) ? withoutIctNote(value) : value;
    return next.handle().pipe(map((body) => (Array.isArray(body) ? body.map(clean) : clean(body))));
  }
}
