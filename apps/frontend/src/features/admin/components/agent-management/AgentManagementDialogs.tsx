import { ImportUsersDialog } from '../ImportUsersDialog';
import { AddUserDialog } from '../AddUserDialog';
import { ResetPasswordDialog } from '../ResetPasswordDialog';
import { EditUserDialog } from '../EditUserDialog';
import { AgentDetailModal } from '../AgentDetailModal';
import { PresetDrawer } from '../PresetDrawer';
import { ExportPreviewDialog } from '../ExportPreviewDialog';
import { AgentComparisonDialog } from '../AgentComparisonDialog';
import { OnboardingTutorial } from '../OnboardingTutorial';
import { ExportPdfDialog } from '../ExportPdfDialog';
import type { AgentStats, User } from '@/types/admin.types';

interface AgentManagementDialogsProps {
    importOpen: boolean;
    onImportClose: () => void;
    addUserOpen: boolean;
    onAddUserClose: () => void;
    resetPasswordOpen: boolean;
    onResetPasswordClose: () => void;
    selectedUser: User | null;
    editUserOpen: boolean;
    onEditUserClose: () => void;
    editingUser: User | null;
    selectedAgentDetail: User | null;
    onAgentDetailClose: () => void;
    agentStats: AgentStats[];
    presetManageOpen: boolean;
    onPresetManageClose: () => void;
    exportPreviewOpen: boolean;
    onExportPreviewClose: () => void;
    selectedSite: string;
    selectedRole: string;
    comparisonOpen: boolean;
    onComparisonClose: () => void;
    /** The two agents checked on the Kinerja Agent tab. */
    comparisonAgents: AgentStats[];
    pdfExportOpen: boolean;
    onPdfExportClose: () => void;
    totalUsers: number;
    showOnboarding: boolean;
    onOnboardingComplete: () => void;
}

export function AgentManagementDialogs({
    importOpen,
    onImportClose,
    addUserOpen,
    onAddUserClose,
    resetPasswordOpen,
    onResetPasswordClose,
    selectedUser,
    editUserOpen,
    onEditUserClose,
    editingUser,
    selectedAgentDetail,
    onAgentDetailClose,
    agentStats,
    presetManageOpen,
    onPresetManageClose,
    exportPreviewOpen,
    onExportPreviewClose,
    selectedSite,
    selectedRole,
    comparisonOpen,
    onComparisonClose,
    comparisonAgents,
    pdfExportOpen,
    onPdfExportClose,
    totalUsers,
    showOnboarding,
    onOnboardingComplete,
}: AgentManagementDialogsProps) {
    return (
        <>
            <ImportUsersDialog
                isOpen={importOpen}
                onClose={onImportClose}
            />
            <AddUserDialog
                isOpen={addUserOpen}
                onClose={onAddUserClose}
            />
            <ResetPasswordDialog
                isOpen={resetPasswordOpen}
                onClose={onResetPasswordClose}
                user={selectedUser}
            />
            <EditUserDialog
                isOpen={editUserOpen}
                onClose={onEditUserClose}
                user={editingUser}
            />
            <AgentDetailModal
                isOpen={!!selectedAgentDetail}
                onClose={onAgentDetailClose}
                agent={selectedAgentDetail ? (() => {
                    // Compute once — avoids 5 separate .find() calls per render
                    const stat = agentStats.find(a => a.id === selectedAgentDetail.id);
                    return {
                        id: selectedAgentDetail.id,
                        fullName: selectedAgentDetail.fullName,
                        email: selectedAgentDetail.email,
                        role: selectedAgentDetail.role,
                        department: selectedAgentDetail.department,
                        isActive: selectedAgentDetail.isActive,
                        openTickets: stat?.openTickets,
                        inProgressTickets: stat?.inProgressTickets,
                        resolvedThisWeek: stat?.resolvedThisWeek,
                        resolvedThisMonth: stat?.resolvedThisMonth,
                        slaCompliance: stat?.slaCompliance,
                    };
                })() : null}
            />

            {/* Preset Drawer */}
            <PresetDrawer
                isOpen={presetManageOpen}
                onClose={onPresetManageClose}
            />

            {/* Export Preview Dialog */}
            <ExportPreviewDialog
                isOpen={exportPreviewOpen}
                onClose={onExportPreviewClose}
                siteFilter={selectedSite}
                roleFilter={selectedRole}
            />

            {/* Agent Comparison Dialog */}
            <AgentComparisonDialog
                isOpen={comparisonOpen}
                onClose={onComparisonClose}
                agents={comparisonAgents}
            />

            {/* PDF Export Dialog */}
            <ExportPdfDialog
                isOpen={pdfExportOpen}
                onClose={onPdfExportClose}
                siteFilter={selectedSite}
                totalUsers={totalUsers}
            />

            {/* Onboarding Tutorial */}
            {showOnboarding && (
                <OnboardingTutorial onComplete={onOnboardingComplete} />
            )}
        </>
    );
}
