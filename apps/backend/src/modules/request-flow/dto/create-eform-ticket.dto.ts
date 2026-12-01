import { OmitType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CreateEFormRequestDto } from '../../eform-request/dto/create-eform-request.dto';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from './create-hardware-ticket.dto';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'Tanggal harus berformat YYYY-MM-DD';

/**
 * The e-form request as the unified ticket form sends it. IT picks the approval route (and any GM) during review, so
 * there is no GM pick and `managerId` (inherited, optional) is only the requester's proposal. Proposals drafted from a
 * ticket (`draftId`) are not completed through this form.
 */
export class CreateEformTicketDto extends OmitType(CreateEFormRequestDto, ['gmApproverId', 'draftId', 'signatureData'] as const) {
    @Matches(ISO_DAY, { message: DATE_MESSAGE })
    @IsISO8601({ strict: true }, { message: DATE_MESSAGE })
    startDate: string;

    /** The requester's signature from the pad: a PNG data URL, as on the hardware form (optional when using saved signature). */
    @ValidateIf((o: CreateEformTicketDto) => !o.useSavedSignature)
    @IsString()
    @MaxLength(HARDWARE_TICKET_LIMITS.signatureMaxChars)
    @Matches(PNG_DATA_URL, { message: 'Tanda tangan harus gambar PNG' })
    signatureData?: string;

    @IsOptional()
    @IsBoolean()
    useSavedSignature?: boolean;

    @IsOptional()
    @IsIn(['saved', 'draw', 'upload'])
    signatureSource?: 'saved' | 'draw' | 'upload';

    @IsOptional()
    @IsBoolean()
    saveForNext?: boolean;

    /** Left out for permanent access (Website, Email, Synology NAS). */
    @IsOptional()
    @Matches(ISO_DAY, { message: DATE_MESSAGE })
    @IsISO8601({ strict: true }, { message: DATE_MESSAGE })
    endDate?: string;
}
