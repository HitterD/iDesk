import { approverLabels, type LabelSubject } from '../domain/approver-labels';
import type { ApprovalRoute } from '../domain/approval-route';
import type { ApprovalStep } from '../domain/approval-phase';

export const NOT_REQUIRED_PDF = 'Tidak diperlukan';

export function approvalPdfSlots(subject: LabelSubject, route: ApprovalRoute | null) {
    const { step } = approverLabels(subject);
    const steps: ApprovalStep[] = ['MANAGER', 'GM'];
    return steps.map((role) => ({
        role, label: step[role], required: role === 'MANAGER' ? route === 'MANAGER' || route === 'MANAGER_GM' : route === 'MANAGER_GM',
    }));
}
