import type { RequestFlowView } from './flowTypes';

export function flowApprovalLabels(view: Pick<RequestFlowView, 'kind' | 'eform'>) {
    return view.kind === 'EFORM' && (!view.eform || view.eform.formType === 'VPN')
        ? { manager: 'Atasan', gm: 'GM' }
        : { manager: 'Atasan langsung', gm: 'Atasan tidak langsung' };
}

export function canEditRequest(view: RequestFlowView): boolean {
    return (view.viewerRoleInFlow === 'ICT' || view.viewerRoleInFlow === 'REQUESTER') && !['confirm', 'done', 'rejected'].includes(view.phase);
}
