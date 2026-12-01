import { IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { HARDWARE_TICKET_LIMITS, PNG_DATA_URL } from '../../request-flow/dto/create-hardware-ticket.dto';

export class ApproveManagerDto {
  @ValidateIf((o: ApproveManagerDto) => o.action === 'APPROVE')
  @IsString()
  @IsNotEmpty({ message: 'Tanda tangan wajib diisi' })
  @MaxLength(HARDWARE_TICKET_LIMITS.signatureMaxChars)
  @Matches(PNG_DATA_URL, { message: 'Tanda tangan harus gambar PNG' })
  signatureData?: string;

  @IsString()
  @IsOptional()
  rejectionReason?: string;

  @IsIn(['APPROVE', 'REJECT'])
  @IsNotEmpty()
  action: 'APPROVE' | 'REJECT';
}
