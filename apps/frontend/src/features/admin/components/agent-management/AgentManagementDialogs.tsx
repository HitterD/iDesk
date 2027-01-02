import { ImportUsersDialog } from '../ImportUsersDialog';
import { AddUserDialog } from '../AddUserDialog';
import { ResetPasswordDialog } from '../ResetPasswordDialog';
import { PresetDrawer } from '../PresetDrawer';
import { ExportUsersDialog, type ExportTarget } from '../ExportUsersDialog';
import { OnboardingTutorial } from '../OnboardingTutorial';
import { ExportPdfDialog } from '../ExportPdfDialog';
import type { User } from '@/types/admin.types';

interface AgentManagementDialogsProps {
    importOpen: boolean;
    onImportClose: () => void;
    addUserOpen: boolean;
    onAddUserClose: () => void;
    resetPasswordOpen: boolean;
    onResetPasswordClose: () => void;
    selectedUser: User | null;
    presetManageOpen: boolean;
    onPresetManageClose: () => void;
    /** What to export; null while the dialog is closed. */
    exportTarget: ExportTarget | null;
    onExportClose: () => void;
    selectedSite: string;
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
    presetManageOpen,
    onPresetManageClose,
    exportTarget,
    onExportClose,
    selectedSite,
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
            {/* Preset Drawer */}
            <PresetDrawer
                isOpen={presetManageOpen}
                onClose={onPresetManageClose}
            />

            {exportTarget && <ExportUsersDialog target={exportTarget} onClose={onExportClose} />}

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
