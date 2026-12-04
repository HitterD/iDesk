import { OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
    ArrayMaxSize, ArrayMinSize, IsArray, IsISO8601, IsNotEmpty, IsObject, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested,
} from 'class-validator';
import { CreateEFormRequestDto } from '../../eform-request/dto/create-eform-request.dto';
import { HARDWARE_TICKET_LIMITS } from './create-hardware-ticket.dto';
import { EDIT_REASON_MAX, EDIT_REASON_MIN, EditItemLineDto } from './edit-items.dto';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'Tanggal harus berformat YYYY-MM-DD';
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const trimEach = ({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim() : v)) : value);

/**
 * Every field of a hardware request after it was filed (owner decision 22-C), from the same form as the filing. The
 * items use the item-edit lines so units that are bought or arrived keep their id. No signature: the requester's own
 * signature stays; approvers sign again when theirs became void.
 */
export class EditHardwareDetailsDto {
    @Transform(trim) @IsString() @Length(HARDWARE_TICKET_LIMITS.titleMin, HARDWARE_TICKET_LIMITS.titleMax)
    title: string;

    @Transform(trim) @IsString() @Length(1, HARDWARE_TICKET_LIMITS.justificationMax)
    justification: string;

    @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(HARDWARE_TICKET_LIMITS.divisionMax)
    division: string;

    @IsArray() @ArrayMinSize(1) @ArrayMaxSize(HARDWARE_TICKET_LIMITS.recipientsMax) @Transform(trimEach)
    @IsString({ each: true }) @Length(1, HARDWARE_TICKET_LIMITS.nameMax, { each: true })
    recipients: string[];

    @IsArray() @ArrayMinSize(1) @ArrayMaxSize(HARDWARE_TICKET_LIMITS.itemsMax)
    @ValidateNested({ each: true }) @Type(() => EditItemLineDto)
    items: EditItemLineDto[];

    @Transform(trim) @IsString() @Length(EDIT_REASON_MIN, EDIT_REASON_MAX)
    reason: string;
}

/** Every answer of an e-form after it was filed. The access type itself cannot change (that is a new request). */
export class EditEformDetailsDto extends OmitType(CreateEFormRequestDto, ['formType', 'gmApproverId', 'draftId', 'signatureData', 'managerId', 'termsAccepted'] as const) {
    @Matches(ISO_DAY, { message: DATE_MESSAGE }) @IsISO8601({ strict: true }, { message: DATE_MESSAGE })
    startDate: string;

    @IsOptional() @Matches(ISO_DAY, { message: DATE_MESSAGE }) @IsISO8601({ strict: true }, { message: DATE_MESSAGE })
    endDate?: string;

    @IsObject()
    formData: Record<string, unknown>;

    @Transform(trim) @IsString() @Length(EDIT_REASON_MIN, EDIT_REASON_MAX)
    reason: string;
}
