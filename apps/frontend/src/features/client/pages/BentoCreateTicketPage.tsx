import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Search } from 'lucide-react';
import api from '@/lib/api';
import { toast } from 'sonner';
import { useAuth } from '@/stores/useAuth';
import { useBeforeUnloadGuard } from '@/hooks/useUnsavedChanges';
import { useMyPermissions } from '@/hooks/usePermissions';
import { logger } from '@/lib/logger';
import { lockBodyScroll, unlockBodyScroll } from '@/lib/scrollLock';
import {
    ATTACHMENT_TOTAL_ERROR,
    MAX_ATTACHMENTS_PER_TICKET,
    fitsAttachmentTotal,
    validateAttachmentFile,
} from '@/lib/file-validation';
import { RequesterSelector } from '../components/RequesterSelector';
import { ConfirmationDialog } from '@/components/ui/ConfirmationDialog';
import {
    BASE_CATEGORY_OPTIONS,
    REQUEST_CARDS,
    isRequestType,
    TICKETING_CARDS,
    TICKET_FORM_CONFIG,
    TICKET_TYPES,
    matchesCatalogQuery,
    type TicketCardConfig,
    templateKey,
    type TicketTemplate,
    type TicketType,
} from '../components/create-ticket/createTicketConfig';
import { TicketCatalogSection, TicketTypeCard } from '../components/create-ticket/TicketTypeCard';
import {
    CriticalReasonField,
    DraftStatus,
    ErrorBanner,
    SubmitBar,
    TemplateChips,
    TicketFormHeader,
    TicketFormRow,
    TicketFormSection,
    TitleField,
    UrgencySegment,
} from '../components/create-ticket/TicketFormSection';
import { DescriptionComposer, type PreviewItem } from '../components/create-ticket/DescriptionComposer';
import {
    criticalReasonError, descriptionError, invalidFields, mapSubmitError, titleError, validateTicketForm,
    type TicketField, type TicketFormErrors,
} from '../components/create-ticket/createTicketValidation';
import { AddAttributeModal, ClassificationFields, LightboxModal, type AttributeKind } from '../components/create-ticket/ClassificationFields';
import { useMyTemplateControls } from '../components/create-ticket/MyTemplatesBar';
import { RequestFormScreen } from '../components/create-request/RequestFormScreen';

interface TicketDraft {
    title: string;
    description: string;
    priority: string;
    category: string;
    device: string;
    software: string;
    criticalReason?: string;
    savedAt: string;
}

/** Shape returned by GET /ticket-attributes (see backend ticket-attributes.service.ts). */
interface TicketAttribute {
    id: string;
    type: string;
    value: string;
}

interface TicketAttributes {
    categories: TicketAttribute[];
    priorities: TicketAttribute[];
    devices: TicketAttribute[];
    software: TicketAttribute[];
}

const DRAFT_AUTOSAVE_DELAY_MS = 2_000;

/** Drafts are scoped per user so a shared PC never shows one person's draft to the next. Cleared on logout. */
const getDraftStorageKey = (userId: string | undefined, type: TicketType) => `ticket-draft-${userId ?? 'anon'}-${type}`;

function getInitialTicketType(value: string | null): TicketType {
    return value && TICKET_TYPES.includes(value as TicketType) ? value as TicketType : 'none';
}

/** Text another page hands to a new ticket via router state (never the URL). A saved draft wins. */
export interface TicketPrefill { title?: string; description?: string; category?: string }

/** Option values stay the attribute's stored value (what the backend expects); IDs keep keys unique. */
const toPickerOptions = (attrs: TicketAttribute[]) => attrs.map(attr => ({ value: attr.value, label: attr.value }));

export const BentoCreateTicketPage: React.FC = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const location = useLocation();
    // e.g. Settings > Profil "Laporkan data salah"; read once, when the page opens.
    const [initialPrefill] = useState(() => (location.state as { prefill?: TicketPrefill } | null)?.prefill);
    const queryClient = useQueryClient();
    const { user } = useAuth();
    const { data: myPermissions } = useMyPermissions();
    const [isLoading, setIsLoading] = useState(false);
    const isStaff = Boolean(user?.role && user.role !== 'USER');
    // null = the ticket is for the staff member themself.
    const [requesterId, setRequesterId] = useState<string | null>(null);

    const initialType = getInitialTicketType(searchParams.get('type'));
    const [ticketType, setTicketType] = useState<TicketType>(initialType);

    const [attributes, setAttributes] = useState<TicketAttributes>({ categories: [], priorities: [], devices: [], software: [] });
    const [attributesError, setAttributesError] = useState(false);
    const [showAddModal, setShowAddModal] = useState<{ type: string; show: boolean }>({ type: '', show: false });
    const [newAttributeValue, setNewAttributeValue] = useState('');
    const [isAddingAttribute, setIsAddingAttribute] = useState(false);

    const [formData, setFormData] = useState({
        title: '',
        description: '',
        priority: 'MEDIUM',
        category: '',
        device: '',
        software: '',
        criticalReason: '',
    });

    const [selectedTemplate, setSelectedTemplate] = useState<string | null>(null);
    const [confirmLeave, setConfirmLeave] = useState(false);
    const [pendingTemplate, setPendingTemplate] = useState<TicketTemplate | null>(null);
    const [catalogQuery, setCatalogQuery] = useState('');
    const [errors, setErrors] = useState<TicketFormErrors>({});
    // Rejected submits so far: makes empty required fields count as errors and replays the field nudge.
    const [attempt, setAttempt] = useState(0);
    const [submitError, setSubmitError] = useState<string>();
    // Fields flagged by the last rejected submit; editing one drops it, so typing never replays the nudge.
    const [nudged, setNudged] = useState<TicketField[]>([]);
    const titleRef = useRef<HTMLInputElement>(null);
    const descriptionRef = useRef<HTMLTextAreaElement>(null);
    const criticalReasonRef = useRef<HTMLTextAreaElement>(null);
    const resetValidation = () => { setErrors({}); setAttempt(0); setSubmitError(undefined); setNudged([]); };

    const focusField = (field: TicketField) => {
        const el = { title: titleRef, description: descriptionRef, criticalReason: criticalReasonRef }[field].current;
        if (!el) return;
        const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView?.({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
        el.focus({ preventScroll: true });
    };

    const [files, setFiles] = useState<File[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [lightboxItem, setLightboxItem] = useState<PreviewItem | null>(null);

    // Object URL Map for image previews (cleaned up on file removal / unmount)
    const filePreviewMap = useMemo(() => {
        const map = new Map<File, string>();
        files.forEach((file) => {
            if (file.type.startsWith('image/')) {
                map.set(file, URL.createObjectURL(file));
            }
        });
        return map;
    }, [files]);

    useEffect(() => {
        return () => {
            filePreviewMap.forEach((url) => URL.revokeObjectURL(url));
        };
    }, [filePreviewMap]);

    const [hasDraft, setHasDraft] = useState(false);
    const [lastSaved, setLastSaved] = useState<Date | null>(null);
    const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);

    // Sync ticketType with URL searchParams if it changes
    useEffect(() => {
        const typeFromUrl = getInitialTicketType(searchParams.get('type'));
        if (typeFromUrl !== ticketType) {
            setTicketType(typeFromUrl);
        }
    }, [searchParams]);

    // Load type-scoped draft whenever ticketType changes
    useEffect(() => {
        if (ticketType === 'none') {
            setHasDraft(false);
            setLastSaved(null);
            setSelectedTemplate(null);
            return;
        }

        const draftKey = getDraftStorageKey(user?.id, ticketType);
        try {
            const savedDraft = localStorage.getItem(draftKey);
            if (savedDraft) {
                const draft: TicketDraft = JSON.parse(savedDraft);
                setFormData({
                    title: draft.title || '',
                    description: draft.description || '',
                    priority: draft.priority || 'MEDIUM',
                    category: draft.category || '',
                    device: draft.device || '',
                    software: draft.software || '',
                    criticalReason: draft.criticalReason || '',
                });
                setLastSaved(new Date(draft.savedAt));
                setHasDraft(true);
            } else {
                setFormData({
                    title: initialPrefill?.title ?? '',
                    description: initialPrefill?.description ?? '',
                    priority: 'MEDIUM',
                    category: initialPrefill?.category ?? '',
                    device: '',
                    software: '',
                    criticalReason: '',
                });
                setHasDraft(false);
                setLastSaved(null);
            }
        } catch (error) {
            logger.error('Failed to load scoped draft:', error);
        }
        resetValidation();
        setSelectedTemplate(null);
    }, [ticketType, user?.id, initialPrefill]);

    // Auto-save draft per ticket type (debounced)
    const saveDraft = useCallback(() => {
        if (ticketType === 'none') return;
        if (!formData.title.trim() && !formData.description.trim()) {
            return;
        }

        const draftKey = getDraftStorageKey(user?.id, ticketType);
        try {
            const draft: TicketDraft = {
                ...formData,
                savedAt: new Date().toISOString(),
            };
            localStorage.setItem(draftKey, JSON.stringify(draft));
            setLastSaved(new Date());
            setHasDraft(true);
        } catch (error) {
            logger.error('Failed to save scoped draft:', error);
        }
    }, [formData, ticketType, user?.id]);

    useEffect(() => {
        if (ticketType === 'none') return;

        if (autoSaveTimerRef.current) {
            clearTimeout(autoSaveTimerRef.current);
        }

        autoSaveTimerRef.current = setTimeout(() => {
            saveDraft();
        }, DRAFT_AUTOSAVE_DELAY_MS);

        return () => {
            if (autoSaveTimerRef.current) {
                clearTimeout(autoSaveTimerRef.current);
            }
        };
    }, [formData, saveDraft, ticketType]);

    const clearDraft = useCallback(() => {
        if (ticketType === 'none') return;
        const draftKey = getDraftStorageKey(user?.id, ticketType);
        let snapshot: TicketDraft | null = null;
        try {
            const raw = localStorage.getItem(draftKey);
            if (raw) snapshot = JSON.parse(raw) as TicketDraft;
        } catch { /* ignore */ }

        try {
            localStorage.removeItem(draftKey);
            setHasDraft(false);
            setLastSaved(null);
            setSelectedTemplate(null);
            setFormData({
                title: '',
                description: '',
                priority: 'MEDIUM',
                category: '',
                device: '',
                software: '',
                criticalReason: '',
            });
            resetValidation();
            toast.success('Draft dibersihkan', snapshot ? {
                description: 'Draft formulir berhasil dihapus.',
                action: {
                    label: 'Undo',
                    onClick: () => {
                        if (!snapshot) return;
                        try {
                            localStorage.setItem(draftKey, JSON.stringify(snapshot));
                            setFormData({
                                title: snapshot.title || '',
                                description: snapshot.description || '',
                                priority: snapshot.priority || 'MEDIUM',
                                category: snapshot.category || '',
                                device: snapshot.device || '',
                                software: snapshot.software || '',
                                criticalReason: snapshot.criticalReason || '',
                            });
                            setLastSaved(snapshot.savedAt ? new Date(snapshot.savedAt) : new Date());
                            setHasDraft(true);
                            toast.success('Draft dipulihkan');
                        } catch (e) { logger.error('Failed to restore draft:', e); }
                    },
                },
            } : undefined);
        } catch (error) {
            logger.error('Failed to clear draft:', error);
        }
    }, [ticketType, user?.id]);

    const fetchAttributes = async () => {
        try {
            const res = await api.get('/ticket-attributes');
            setAttributes({
                categories: res.data?.categories ?? [],
                priorities: res.data?.priorities ?? [],
                devices: res.data?.devices ?? [],
                software: res.data?.software ?? [],
            });
            setAttributesError(false);
        } catch (error) {
            logger.error('Failed to fetch attributes:', error);
            setAttributesError(true);
        }
    };

    useEffect(() => {
        fetchAttributes();
    }, []);

    const handleCloseAddModal = useCallback(() => {
        setShowAddModal({ type: '', show: false });
        setNewAttributeValue('');
    }, []);


    useEffect(() => {
        if (!showAddModal.show && !lightboxItem) return;
        lockBodyScroll();
        return unlockBodyScroll;
    }, [showAddModal.show, lightboxItem]);

    const handleAddAttribute = async () => {
        if (!newAttributeValue.trim() || isAddingAttribute) return;
        setIsAddingAttribute(true);
        try {
            await api.post('/ticket-attributes', { type: showAddModal.type, value: newAttributeValue.trim() });
            toast.success('Pilihan berhasil ditambahkan');
            setNewAttributeValue('');
            setShowAddModal({ type: '', show: false });
            fetchAttributes();
        } catch (error: any) {
            logger.error('Failed to add attribute:', error);
            toast.error(error.response?.data?.message || 'Gagal menambahkan pilihan');
        } finally {
            setIsAddingAttribute(false);
        }
    };

    // Robust file addition helper (shared by input, paste, and drag-and-drop)
    const addFiles = useCallback((picked: File[]) => {
        if (!picked || picked.length === 0) return;

        const accepted: File[] = [];
        for (const file of picked) {
            if (files.length + accepted.length >= MAX_ATTACHMENTS_PER_TICKET) {
                toast.error(`Maksimal ${MAX_ATTACHMENTS_PER_TICKET} lampiran`);
                break;
            }
            const isDuplicate = [...files, ...accepted].some(
                (f) => f.name === file.name && f.size === file.size,
            );
            if (isDuplicate) continue;

            const result = validateAttachmentFile(file);
            if (!result.valid) {
                toast.error(`${file.name}: ${result.error}`);
                continue;
            }
            if (!fitsAttachmentTotal([...files, ...accepted, file])) {
                toast.error(`${file.name}: ${ATTACHMENT_TOTAL_ERROR}`);
                continue;
            }
            accepted.push(file);
        }

        if (accepted.length > 0) {
            setFiles((prev) => [...prev, ...accepted]);
        }
    }, [files]);

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const picked = Array.from(e.target.files ?? []);
        e.target.value = '';
        addFiles(picked);
    };

    const handleRemoveFile = (index: number) => {
        setFiles((prev) => prev.filter((_, i) => i !== index));
        if (lightboxItem && lightboxItem.index === index) {
            setLightboxItem(null);
        }
    };

    // Paste handler for clipboard screenshot / images
    const handlePaste = (e: React.ClipboardEvent) => {
        const clipboardFiles = Array.from(e.clipboardData?.files || []);
        if (clipboardFiles.length > 0) {
            addFiles(clipboardFiles);
            toast.success(`${clipboardFiles.length} file gambar ditempel dari clipboard`);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        const found = validateTicketForm(formData);
        const missing = invalidFields(found);
        if (missing.length > 0) {
            setErrors(found);
            setSubmitError(undefined);
            setNudged(missing);
            setAttempt((n) => n + 1);
            focusField(missing[0]);
            return;
        }

        setSubmitError(undefined);
        setIsLoading(true);
        try {
            const formDataToSend = new FormData();

            if (ticketType === 'oracle-request') {
                formDataToSend.append('title', formData.title);
                formDataToSend.append('description', formData.description);
                formDataToSend.append('priority', formData.priority || 'MEDIUM');
                formDataToSend.append('category', 'ORACLE_REQUEST');
                formDataToSend.append('ticketType', 'ORACLE_REQUEST');
            } else if (ticketType === 'web-dev-request') {
                formDataToSend.append('title', formData.title);
                formDataToSend.append('description', formData.description);
                formDataToSend.append('priority', formData.priority || 'MEDIUM');
                formDataToSend.append('category', 'WEB_DEV_REQUEST');
                formDataToSend.append('ticketType', 'WEB_DEV_REQUEST');
            } else if (ticketType === 'mobile-dev-request') {
                formDataToSend.append('title', formData.title);
                formDataToSend.append('description', formData.description);
                formDataToSend.append('priority', formData.priority || 'MEDIUM');
                formDataToSend.append('category', 'MOBILE_DEV_REQUEST');
                formDataToSend.append('ticketType', 'MOBILE_DEV_REQUEST');
            } else {
                formDataToSend.append('title', formData.title);
                formDataToSend.append('description', formData.description);
                formDataToSend.append('priority', formData.priority);
                formDataToSend.append('category', formData.category);
                if (formData.device) formDataToSend.append('device', formData.device);
                if (formData.software) formDataToSend.append('software', formData.software);
            }

            if (formData.priority === 'CRITICAL' && formData.criticalReason) {
                formDataToSend.append('criticalReason', formData.criticalReason);
            }

            if (isStaff && requesterId) {
                formDataToSend.append('requesterId', requesterId);
            }

            files.forEach((file) => {
                formDataToSend.append('files', file);
            });

            const createRes = await api.post('/tickets', formDataToSend, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                },
            });
            const createdTicketId = createRes?.data?.id;

            // Clear draft for this specific ticket type
            if (ticketType !== 'none') {
                localStorage.removeItem(getDraftStorageKey(user?.id, ticketType));
                setHasDraft(false);
                setLastSaved(null);
            }

            toast.success('Tiket berhasil dibuat!');
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            queryClient.invalidateQueries({ queryKey: ['tickets', 'oracle-k2'] });
            queryClient.invalidateQueries({ queryKey: ['tickets', 'web-dev'] });
            queryClient.invalidateQueries({ queryKey: ['tickets', 'mobile-dev'] });
            queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });

            // Staff land on the agent detail page (they keep requester-level
            // access even when the ticket belongs to another team); /client/*
            // is USER-only.
            if (isStaff) {
                navigate(createdTicketId ? `/tickets/${createdTicketId}` : '/tickets/list?filter=created_by_me');
            } else {
                navigate(createdTicketId ? `/client/tickets/${createdTicketId}` : '/client/my-tickets');
            }
        } catch (error: any) {
            logger.error('Failed to create ticket:', error);
            const { fields, message } = mapSubmitError(error);
            setSubmitError(message);
            toast.error(message);
            const rejected = invalidFields(fields);
            if (rejected.length > 0) {
                setErrors(fields);
                setNudged(rejected);
                setAttempt((n) => n + 1);
                focusField(rejected[0]);
            }
        } finally {
            setIsLoading(false);
        }
    };

    const canAccessPage = useCallback((pageKey?: string): boolean => {
        if (!pageKey) return true;
        if (user?.role === 'ADMIN') return true;

        if (myPermissions?.pageAccess) {
            return myPermissions.pageAccess[pageKey] === true;
        }

        const roleDefaults: Record<string, string[]> = {
            USER: ['dashboard', 'tickets', 'hardware_requests', 'eform_access', 'zoom_calendar', 'knowledge_base', 'notifications'],
            AGENT: ['my_dashboard', 'dashboard', 'tickets', 'hardware_requests', 'eform_access', 'zoom_calendar', 'knowledge_base', 'notifications', 'reports', 'renewal'],
            AGENT_OPERATIONAL_SUPPORT: ['my_dashboard', 'dashboard', 'tickets', 'hardware_requests', 'eform_access', 'zoom_calendar', 'knowledge_base', 'notifications', 'reports', 'renewal'],
            AGENT_ADMIN: ['my_dashboard', 'dashboard', 'tickets', 'hardware_requests', 'eform_access', 'zoom_calendar', 'knowledge_base', 'notifications', 'reports', 'renewal'],
            AGENT_ORACLE: ['my_dashboard', 'oracle_k2_tickets', 'web_dev_tickets', 'notifications'],
            AGENT_WEB_DEV: ['my_dashboard', 'web_dev_tickets', 'oracle_k2_tickets', 'mobile_dev_tickets', 'notifications'],
            AGENT_MOBILE_DEV: ['my_dashboard', 'mobile_dev_tickets', 'oracle_k2_tickets', 'web_dev_tickets', 'notifications'],
            MANAGER: ['dashboard', 'tickets', 'hardware_requests', 'eform_access', 'zoom_calendar', 'reports', 'knowledge_base', 'renewal', 'workloads'],
            ADMIN: ['dashboard', 'tickets', 'oracle_k2_tickets', 'web_dev_tickets', 'mobile_dev_tickets', 'hardware_requests', 'eform_access', 'zoom_calendar', 'knowledge_base', 'notifications', 'reports', 'renewal', 'workloads', 'agents', 'automation', 'audit_logs', 'system_health', 'data_wipe', 'settings'],
        };

        const userRole = (user?.role || 'USER') as string;
        return (roleDefaults[userRole] || roleDefaults['USER']).includes(pageKey);
    }, [user?.role, myPermissions?.pageAccess]);

    const hasDirtyForm = Boolean(formData.title.trim() || formData.description.trim() || formData.category || formData.device || formData.software || formData.criticalReason || files.length > 0);

    // Text is autosaved as a draft, attachments are not: confirm before the tab closes or reloads with files attached.
    useBeforeUnloadGuard(ticketType !== 'none' && files.length > 0);

    const leaveForm = useCallback(() => {
        setConfirmLeave(false);
        if (ticketType !== 'none') {
            setTicketType('none');
        } else {
            navigate(-1);
        }
    }, [ticketType, navigate]);

    const handleBack = useCallback(() => {
        if (ticketType !== 'none' && hasDirtyForm) {
            setConfirmLeave(true);
            return;
        }
        leaveForm();
    }, [ticketType, hasDirtyForm, leaveForm]);

    const applyTemplate = (template: TicketTemplate) => {
        setPendingTemplate(null);
        setSelectedTemplate(templateKey(template));
        setFormData(prev => ({
            ...prev,
            title: template.subject,
            description: template.description,
            priority: template.priority,
            ...(template.category ? { category: template.category } : {}),
            ...(template.device ? { device: template.device } : {}),
            ...(template.software ? { software: template.software } : {}),
        }));
        resetValidation();
    };

    // Template selection helper: typed text is only replaced after the user agrees.
    const handleTemplateClick = (template: TicketTemplate) => {
        if (selectedTemplate === templateKey(template)) {
            setSelectedTemplate(null);
            return;
        }
        const hasOwnText = Boolean(formData.title.trim() || formData.description.trim());
        if (hasOwnText && !selectedTemplate) {
            setPendingTemplate(template);
            return;
        }
        applyTemplate(template);
    };

    const myTemplates = useMyTemplateControls({
        ticketType: ticketType === 'none' || isRequestType(ticketType) ? null : ticketType,
        form: {
            title: formData.title, description: formData.description, priority: formData.priority,
            category: formData.category || null, device: formData.device || null, software: formData.software || null,
        },
        selectedKey: selectedTemplate,
        onPick: handleTemplateClick,
    });

    const updateField = <K extends keyof typeof formData>(key: K, value: (typeof formData)[K]) => {
        setFormData(prev => ({ ...prev, [key]: value }));
        setSubmitError(undefined); // a server message describes the old input
        setNudged(prev => prev.filter(field => field !== key));
    };

    // ==========================================
    // 1. TICKET TYPE SELECTION SCREEN (none)
    // ==========================================
    if (ticketType === 'none') {
        const getBasePath = () => location.pathname.startsWith('/client') ? '/client' : location.pathname.startsWith('/manager') ? '/manager' : '';
        const isVisible = (card: TicketCardConfig) => canAccessPage(card.pageKey) && matchesCatalogQuery(card, catalogQuery);
        const visibleTicketingCards = TICKETING_CARDS.filter(isVisible);
        const visibleRequestCards = REQUEST_CARDS.filter(isVisible);
        const renderCard = (card: TicketCardConfig) => (
            <TicketTypeCard key={card.key} title={card.title} requestKind={card.requestKind} description={card.description} mascotImg={card.mascotImg}
                mascotAlt={card.mascotAlt} ctaLabel={card.ctaLabel}
                onSelect={() => card.action({ setTicketType, navigate, getBasePath })} />
        );

        return (
            <div className="ct-page ct-page-catalog">
                <div className="ct-catalog-top">
                    <header className="ct-catalog-head">
                        <button type="button" onClick={() => navigate(-1)} aria-label="Kembali" className="ct-back">
                            <ArrowLeft aria-hidden="true" />
                        </button>
                        <div className="min-w-0">
                            <h1>Buat Tiket Baru</h1>
                            <p>Pilih jenis bantuan atau pengajuan yang Anda butuhkan</p>
                        </div>
                    </header>

                    <div className="portal-search ct-search">
                        <Search aria-hidden="true" />
                        <input type="search" aria-label="Cari jenis bantuan" value={catalogQuery}
                            onChange={e => setCatalogQuery(e.target.value)} placeholder="Cari jenis bantuan, misal: printer, VPN, Oracle" />
                    </div>
                </div>

                {visibleTicketingCards.length > 0 && (
                    <TicketCatalogSection id="section-ticketing" title="Bantuan & kendala teknis"
                        description="Masalah harian, bug aplikasi, atau kendala perangkat kerja">
                        {visibleTicketingCards.map(renderCard)}
                    </TicketCatalogSection>
                )}

                {visibleRequestCards.length > 0 && (
                    <TicketCatalogSection id="section-requests" title="Pengajuan layanan & akses"
                        description="Pengadaan perangkat baru atau persetujuan hak akses">
                        {visibleRequestCards.map(renderCard)}
                    </TicketCatalogSection>
                )}

                {visibleTicketingCards.length + visibleRequestCards.length === 0 && (
                    <p className="ct-empty" role="status">
                        Tidak ada jenis bantuan yang cocok dengan "{catalogQuery.trim()}". Coba kata lain atau pilih <b>Service Ticket</b> untuk bantuan IT umum.
                    </p>
                )}
            </div>
        );
    }

    // ==========================================
    // 2a. REQUEST FORMS (Hardware / E-Form): their own forms, same page
    // ==========================================
    if (isRequestType(ticketType)) {
        return <RequestFormScreen type={ticketType} onBack={handleBack} renewFrom={searchParams.get('renewFrom')} />;
    }

    // ==========================================
    // 2. TICKET FORMS (service / oracle / web dev / mobile dev)
    // ==========================================
    const config = TICKET_FORM_CONFIG[ticketType];
    const canAddAttribute = user?.role === 'ADMIN' || user?.role === 'AGENT';
    // Never disabled for missing input: a rejected click is what shows the user what is missing.
    const submitDisabled = isLoading;
    const required = attempt > 0;
    const nudgeOf = (field: TicketField) => (nudged.includes(field) ? attempt : 0);
    const missingFields = required ? invalidFields(errors) : [];
    const draftStatus = hasDraft ? <DraftStatus savedAt={lastSaved} onClear={clearDraft} /> : undefined;

    return (
        <div className="ct-page ct-page-form">
            <TicketFormHeader title={config.title} subtitle={config.subtitle} icon={config.icon} tone={config.tone} onBack={handleBack} />
            <TemplateChips templates={config.templates} selected={selectedTemplate} onPick={handleTemplateClick} />
            {myTemplates.chips}

            <form
                noValidate // our own summary + field highlights replace the browser's one-field bubble
                onSubmit={handleSubmit}
                onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLFormElement).requestSubmit(); } }}
                className="ct-form"
            >
                <ErrorBanner message={submitError} fields={missingFields} onJump={focusField} />

                <TicketFormSection>
                    {isStaff && (
                        <div className="ct-row">
                            <RequesterSelector requesterId={requesterId} onChange={setRequesterId} currentUserId={user?.id} />
                        </div>
                    )}
                    <TitleField id={config.titleId} inputRef={titleRef} value={formData.title} error={errors.title} attempt={nudgeOf('title')}
                        placeholder={config.titlePlaceholder}
                        onChange={(val) => {
                            updateField('title', val);
                            setErrors(prev => ({ ...prev, title: titleError(val, required) }));
                        }} />
                    <DescriptionComposer id={config.descriptionId} userId={user?.id} textareaRef={descriptionRef} fileInputRef={fileInputRef}
                        value={formData.description} error={errors.description} attempt={nudgeOf('description')} placeholder={config.descriptionPlaceholder}
                        files={files} previews={filePreviewMap}
                        onChange={(val) => {
                            updateField('description', val);
                            setErrors(prev => ({ ...prev, description: descriptionError(val, required) }));
                        }}
                        onPaste={handlePaste} onPasteImages={addFiles} onDropFiles={addFiles} onFileInput={handleFileChange}
                        onRemoveFile={handleRemoveFile} onPreview={setLightboxItem} />
                </TicketFormSection>

                <TicketFormSection>
                    {config.hasClassification && (
                        <ClassificationFields
                            values={{ category: formData.category, device: formData.device, software: formData.software }}
                            options={{
                                category: [...BASE_CATEGORY_OPTIONS, ...toPickerOptions(attributes.categories ?? [])],
                                device: toPickerOptions(attributes.devices ?? []),
                                software: toPickerOptions(attributes.software ?? []),
                            }}
                            loadFailed={attributesError} canAddAttribute={canAddAttribute}
                            onChange={(key, value) => updateField(key, value)}
                            onRetry={fetchAttributes}
                            onAdd={(kind: AttributeKind) => setShowAddModal({ type: kind, show: true })} />
                    )}
                    <UrgencySegment legendId={`${ticketType}-urgency-label`} value={formData.priority} onChange={(p) => {
                        updateField('priority', p);
                        setErrors(prev => ({ ...prev, criticalReason: criticalReasonError({ ...formData, priority: p }, required) }));
                    }} />
                    {formData.priority === 'CRITICAL' && (
                        <CriticalReasonField id={config.criticalReasonId} inputRef={criticalReasonRef} label={config.criticalReasonLabel}
                            placeholder={config.criticalReasonPlaceholder} value={formData.criticalReason}
                            error={errors.criticalReason} attempt={nudgeOf('criticalReason')}
                            onChange={(v) => {
                                updateField('criticalReason', v);
                                setErrors(prev => ({ ...prev, criticalReason: criticalReasonError({ ...formData, criticalReason: v }, required) }));
                            }} />
                    )}
                </TicketFormSection>

                <SubmitBar draftStatus={draftStatus} disabled={submitDisabled} loading={isLoading}
                    extra={myTemplates.saveButton}
                    label={config.submitLabel} loadingLabel={config.loadingLabel} />
            </form>

            {lightboxItem && (
                <LightboxModal item={lightboxItem} onClose={() => setLightboxItem(null)} onDelete={() => handleRemoveFile(lightboxItem.index)} />
            )}

            <ConfirmationDialog
                appearance="ticket"
                isOpen={confirmLeave}
                title="Yakin ingin kembali?"
                description="Perubahan Anda masih tersimpan sebagai draft."
                cancelText="Tetap di sini"
                confirmText="Kembali"
                onCancel={() => setConfirmLeave(false)}
                onConfirm={leaveForm}
            />

            <ConfirmationDialog
                appearance="ticket"
                isOpen={pendingTemplate !== null}
                title="Ganti isi dengan template?"
                description={`Judul dan detail yang sudah Anda ketik akan diganti dengan template "${pendingTemplate?.label ?? ''}".`}
                cancelText="Batal"
                confirmText="Ganti isi"
                onCancel={() => setPendingTemplate(null)}
                onConfirm={() => { if (pendingTemplate) applyTemplate(pendingTemplate); }}
            />
            {myTemplates.dialogs}

            {config.hasClassification && showAddModal.show && (
                <AddAttributeModal type={showAddModal.type} value={newAttributeValue} busy={isAddingAttribute}
                    onChange={setNewAttributeValue} onConfirm={handleAddAttribute} onClose={handleCloseAddModal} />
            )}
        </div>
    );
};
