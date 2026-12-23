import type { RequestFlowView } from './flowTypes';
import { canEditRequest } from './approvalLabels';
import { canResolveFromFlow, hasOfferedSlots, headerResolveTooltip } from './requestFinalStep';

interface RequestHeaderActionsProps {
    flow: RequestFlowView;
    onEdit: () => void;
    onResolve: () => void;
}

/** Header action buttons for ICT on a request ticket ("Ubah" + "Resolved"). */
export function RequestHeaderActions({ flow, onEdit, onResolve }: RequestHeaderActionsProps) {
    if (flow.viewerRoleInFlow !== 'ICT' || !canEditRequest(flow)) return null;
    const canResolve = canResolveFromFlow(flow.phase, flow.kind);
    const tooltip = headerResolveTooltip(flow.phase, {
        slotsOffered: hasOfferedSlots(flow),
        scheduleStatus: flow.hardware?.schedule?.status ?? null,
        kind: flow.kind,
    });
    return (
        <>
            <button type="button" className="req-btn req-btn--sm td-act-wide" onClick={onEdit}>Ubah</button>
            <button
                type="button"
                className="req-btn req-btn--sm req-btn--primary"
                disabled={!canResolve}
                title={tooltip}
                onClick={onResolve}
            >
                Resolved
            </button>
        </>
    );
}
