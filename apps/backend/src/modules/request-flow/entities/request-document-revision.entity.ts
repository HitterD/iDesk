import {
    Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique,
} from 'typeorm';
import { RequestFlow } from './request-flow.entity';

export type RequestDocumentRevisionKind = 'GEN' | 'DIG' | 'IMP' | 'FIN';
/** OVERLAY: printed on the signed scan itself. TWO_PAGE: the filled system form, then the scan. SYSTEM: that form alone, when nobody had to sign. */
export type FinalDocumentForm = 'OVERLAY' | 'TWO_PAGE' | 'SYSTEM';

/** Which signed form a final document was made from, as it was at that moment. */
export interface SignedFormSourceInfo {
    /** UPLOAD: a version of the signed-form upload. SCAN: the scan imported with a paper signature. */
    kind: 'UPLOAD' | 'SCAN';
    version: number;
    uploadId?: string;
    fileNames: string[];
    receivedAt: string;
}

@Entity('request_document_revisions')
@Unique('UQ_request_document_revisions_flowId_version', ['flowId', 'version'])
export class RequestDocumentRevision {
    @PrimaryGeneratedColumn('uuid') id: string;

    @Column({ type: 'uuid' }) flowId: string;
    @ManyToOne(() => RequestFlow, { nullable: false, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'flowId' }) flow: RequestFlow;

    @Column({ type: 'int' }) version: number;
    @Column({ type: 'varchar', length: 8 }) kind: RequestDocumentRevisionKind;
    @Column({ type: 'varchar', length: 200 }) label: string;
    @Column({ type: 'uuid', nullable: true }) actorId: string | null;
    @Column({ type: 'varchar', nullable: true, select: false }) scanPath: string | null;
    /** The copy every viewer of the document may read; it never carries a password. */
    @Column({ type: 'varchar', nullable: true }) finalPdfName: string | null;
    /** Encrypted copy with the password, only for the requester and ICT; null when the document has no password. */
    @Column({ type: 'varchar', nullable: true, select: false }) fullPdfName: string | null;
    @Column({ type: 'varchar', length: 16, nullable: true }) documentForm: FinalDocumentForm | null;
    @Column({ type: 'text', nullable: true }) correctionReason: string | null;
    @Column({ type: 'jsonb', nullable: true }) signedFormSource: SignedFormSourceInfo | null;
    @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
