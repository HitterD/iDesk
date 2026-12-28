import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { EFormRequest } from './eform-request.entity';

/**
 * STALE: the answers changed after this version was signed (`revisionReason` says which), so it no longer counts.
 * DISCARDED: not used (IT stored the wrong file, or picked it for a correction that is not saved); the versions before it
 * still count. It may be someone else's form, so only IT may see or open it.
 */
export type SignedUploadStatus = 'PENDING_REVIEW' | 'REVISION_REQUESTED' | 'VALIDATED' | 'SUPERSEDED' | 'STALE' | 'DISCARDED';

/** The file as the uploader sent it, kept when iDesk rewrote the document number in the copy shown. */
export interface SignedUploadOriginalFile {
  id: string;
  storedName: string;
  sizeBytes: number;
}

export interface SignedUploadFileMeta {
  id: string;
  storedName: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Set when IT changed the document number and iDesk printed it over the old one: `from` is the number on the paper. */
  numberUpdate?: { from: string; to: string; at: string };
  original?: SignedUploadOriginalFile;
  /** The chat file this is a copy of: who sent it, and its stored path (marks it in the chat). Not set for internal notes. */
  chat?: { path: string; senderName: string };
  /** Sent in the chat before the answers were last edited: the date in the answers may not be the one on this paper. */
  sentBeforeEdit?: boolean;
  /** Picked in "Perbaiki dokumen": DISCARDED until the corrected document is saved with it. */
  forRepair?: boolean;
}

/**
 * Versioned upload of a wet-signed E-Form (1–3 PDF/JPG/PNG files stored privately under uploads/eform-approvals).
 * Re-uploading after a revision creates a new version row without deleting earlier versions.
 */
@Entity('eform_signed_uploads')
@Unique('UQ_eform_signed_uploads_request_version', ['eformRequestId', 'version'])
@Index('IDX_eform_signed_uploads_eformRequestId', ['eformRequestId'])
export class EFormSignedUpload {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  eformRequestId: string;

  @ManyToOne(() => EFormRequest, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'eformRequestId' })
  eformRequest: EFormRequest;

  @Column({ type: 'int' })
  version: number;

  @Column({ type: 'uuid' })
  uploadedById: string;

  @Column({ type: 'varchar', length: 32, default: 'PENDING_REVIEW' })
  status: SignedUploadStatus;

  @Column({ type: 'text', nullable: true })
  revisionReason: string | null;

  @Column({ type: 'uuid', nullable: true })
  reviewedById: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'jsonb' })
  files: SignedUploadFileMeta[];

  /** End date this paper was signed for (YYYY-MM-DD, '' = none on the paper); null when nobody knows yet (see `uploadEndOf`). */
  @Column({ type: 'varchar', length: 10, nullable: true })
  signedEndDate: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
