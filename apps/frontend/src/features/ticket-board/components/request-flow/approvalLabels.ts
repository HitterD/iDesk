import type { RequestFlowView } from './flowTypes';

export function flowApprovalLabels(view: Pick<RequestFlowView, 'kind' | 'eform' | 'signerRuleVersion'>) {
    if (view.kind === 'EFORM' && (!view.eform || view.eform.formType === 'VPN')) {
        return view.signerRuleVersion === 'VPN_2027'
            ? { manager: 'Kadep', kadiv: 'Kadiv', gm: 'GM' }
            : { manager: 'Atasan', gm: 'GM' };
    }
    return { manager: 'Atasan langsung', gm: 'Atasan tidak langsung' };
}

export function canEditRequest(view: RequestFlowView): boolean {
    return (view.viewerRoleInFlow === 'ICT' || view.viewerRoleInFlow === 'REQUESTER') && !['confirm', 'done', 'rejected'].includes(view.phase);
}
