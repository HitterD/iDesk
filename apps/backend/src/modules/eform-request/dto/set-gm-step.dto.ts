import { IsBoolean, IsNotEmpty, IsUUID, ValidateIf } from 'class-validator';

/** ICT decides whether the GM approves this request digitally in iDesk, and who. */
export class SetGmStepDto {
  @IsBoolean()
  requiresGm: boolean;

  /** Required whenever digital GM approval is on; null/absent only when turning the GM step off. */
  @ValidateIf((dto: SetGmStepDto) => dto.requiresGm === true || (dto.gmApproverId !== null && dto.gmApproverId !== undefined))
  @IsNotEmpty({ message: 'GM penyetuju wajib dipilih dan aktif' })
  @IsUUID()
  gmApproverId?: string | null;
}
