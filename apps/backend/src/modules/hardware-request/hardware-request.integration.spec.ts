import { createHardwareTestApp } from '../../../test/hardware-test-app';
import { HardwareRequestCommandService } from './services/hardware-request-command.service';
import { ProcurementDecisionService } from './services/procurement-decision.service';
import { HardwareRequestQueryService } from './services/hardware-request-query.service';
import { HardwareCatalogService } from './services/hardware-catalog.service';
import { HardwareCommentService } from './services/hardware-comment.service';
import { ItemCategory } from './domain/enums/item-category.enum';
import { RequestStatus } from './domain/enums/request-status.enum';
import { HardwareRole } from './domain/enums/hardware-role.enum';

const maybeDescribe = process.env.TEST_DATABASE_URL ? describe : describe.skip;

maybeDescribe('HardwareRequest happy path (integration)', () => {
    let testApp: Awaited<ReturnType<typeof createHardwareTestApp>>;
    let commands: HardwareRequestCommandService;
    let procurement: ProcurementDecisionService;
    let queries: HardwareRequestQueryService;
    let catalog: HardwareCatalogService;
    let comments: HardwareCommentService;
    let userId: string;
    let leadId: string;
    let procId: string;
    let siteId: string;

    beforeAll(async () => {
        testApp = await createHardwareTestApp();
        const { app, newUser } = testApp;
        commands = app.get(HardwareRequestCommandService);
        procurement = app.get(ProcurementDecisionService);
        queries = app.get(HardwareRequestQueryService);
        catalog = app.get(HardwareCatalogService);
        comments = app.get(HardwareCommentService);

        userId = await newUser('Test User');
        leadId = await newUser('Test Lead');
        procId = await newUser('Test Proc');
        siteId = testApp.siteId;
    }, 60_000);

    afterAll(async () => {
        await testApp?.close();
    });

    it('runs DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → PROCUREMENT → INSTALLATION', async () => {
        const cat = await catalog.create({
            code: `TEST-${Date.now()}`, name: 'Test Laptop', category: ItemCategory.LAPTOP,
        } as any);

        const draft = await commands.createDraft(userId, siteId, 'AGENT' as any, {
            siteId, justification: 'Integration test journey end to end',
            items: [{ catalogId: cat.id, quantity: 1 }],
        } as any);
        expect(draft.status).toBe(RequestStatus.DRAFT);

        const submitted = await commands.submit(userId, draft.id);
        expect(submitted.status).toBe(RequestStatus.SUBMITTED);

        const reviewed = await commands.review(leadId, draft.id);
        expect(reviewed.status).toBe(RequestStatus.UNDER_REVIEW);

        const approved = await commands.approve(leadId, draft.id);
        expect(approved.status).toBe(RequestStatus.APPROVED);

        const itemId = approved.items[0].id;
        const procured = await commands.updateItem(procId, draft.id, itemId, {
            actualCost: 15000000, vendor: 'Acme', invoiceNumber: 'INV-1',
        } as any);
        expect(procured.status).toBe(RequestStatus.PROCUREMENT);

        await procurement.decideItems(draft.id, { decisions: [{ itemId, decision: 'APPROVED' }] }, procId);
        const complete = await procurement.completeProcurement(draft.id, {}, procId);
        expect(complete.status).toBe(RequestStatus.AWAITING_DELIVERY);

        // Comment by user
        const c1 = await comments.add(
            { id: userId, role: HardwareRole.USER }, draft.id, { body: 'Thanks!' },
        );
        expect(c1.body).toBe('Thanks!');

        // Query from user scope shows it
        const list = await queries.list(
            { id: userId, role: HardwareRole.USER }, { page: 1, pageSize: 10 } as any,
        );
        expect(list.rows.map((r) => r.id)).toContain(draft.id);
    });
});
