import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Brackets, SelectQueryBuilder } from 'typeorm';
import { Ticket } from '../ticketing/entities/ticket.entity';
import { User } from '../users/entities/user.entity';
import { Article, ArticleVisibility } from '../knowledge-base/entities/article.entity';
import { HardwareRequest } from '../hardware-request/domain/entities/hardware-request.entity';
import { SavedSearch } from './entities/saved-search.entity';
import { CacheService } from '../../shared/core/cache';
import { UserRole } from '../users/enums/user-role.enum';
import { resolveSiteScope, scopeKey } from '../../shared/core/utils/site-scope.util';
import { applySiteFilter, isCrossSiteRole as isTicketCrossSiteRole } from '../ticketing/utils/site-access.util';
import { ServiceScope, applyServiceScopeFilter, scopeOfRole } from '../../shared/core/utils/service-scope.util';
import { hideUnsubmittedDrafts } from '../ticketing/utils/draft-visibility.util';
import { applyTicketSearch, containsPattern, ticketSearchRank, ticketSearchTokens } from '../ticketing/utils/ticket-search.util';
import { 
    SearchFilterDto, 
    SearchQueryDto, 
    SearchScope 
} from './dto/search-filter.dto';
import { 
    SearchResultDto, 
    TicketSearchResult, 
    UserSearchResult, 
    ArticleSearchResult,
    SearchSuggestionDto,
} from './dto/search-result.dto';

/** How many newest matches the header search ranks before it keeps the best few. */
const RANK_WINDOW = 50;

/** Best match first (exact number, number, title, rest); newest first within each rank. */
function rankTickets<T extends { ticketNumber?: string | null; title?: string | null }>(tickets: T[], query: string): T[] {
    return tickets
        .map((ticket, position) => ({ ticket, position, rank: ticketSearchRank(ticket, query) }))
        .sort((a, b) => a.rank - b.rank || a.position - b.position)
        .map(({ ticket }) => ticket);
}

/** Who is searching: every query is limited to what this caller may see. */
export interface SearchActor {
    userId: string;
    role: UserRole;
    siteId: string | null;
}

/** Cache partition: requesters see only their own rows, staff share per role + site. */
function actorCacheKey(actor: SearchActor): string {
    if (actor.role === UserRole.USER) return `user:${actor.userId}`;
    const site = isTicketCrossSiteRole(actor.role) ? 'all' : scopeKey(actor);
    return `${actor.role}:${site}`;
}

/** Staff whose service scope is not ICT (today: HC_ADMIN). ICT-only search results stay closed to them. */
const isOtherScopeStaff = (role: string) => {
    const scope = scopeOfRole(role);
    return scope !== null && scope !== ServiceScope.ICT;
};

@Injectable()
export class SearchService {
    private readonly logger = new Logger(SearchService.name);

    constructor(
        @InjectRepository(Ticket)
        private readonly ticketRepo: Repository<Ticket>,
        @InjectRepository(User)
        private readonly userRepo: Repository<User>,
        @InjectRepository(Article)
        private readonly articleRepo: Repository<Article>,
        @InjectRepository(HardwareRequest)
        private readonly hardwareRequestRepo: Repository<HardwareRequest>,
        @InjectRepository(SavedSearch)
        private readonly savedSearchRepo: Repository<SavedSearch>,
        private readonly cacheService: CacheService,
    ) {}

    /**
     * Unified search across multiple entities
     */
    async search(
        dto: SearchQueryDto,
        visibilities: ArticleVisibility[],
        actor: SearchActor,
    ): Promise<SearchResultDto> {
        const startTime = Date.now();
        const { q: query, limit = 20, page = 1, ...filters } = dto;
        // No result cache: a ticket created or changed a moment ago must show up straight away.

        const scopes: SearchScope[] = filters.scope || ['tickets', 'users', 'articles', 'hardware-requests'];
        const offset = (page - 1) * limit;
        
        const results: SearchResultDto = {
            tickets: [],
            users: [],
            articles: [],
            hardwareRequests: [],
            totalCount: 0,
            timing: 0,
            page,
            limit,
            hasMore: false,
        };

        // Run searches in parallel
        const searchPromises: Promise<void>[] = [];

        if (scopes.includes('tickets')) {
            searchPromises.push(
                this.searchTickets(query, filters, limit + 1, offset, actor).then(r => {
                    results.tickets = r.slice(0, limit);
                    results.totalCount += r.length;
                    if (r.length > limit) results.hasMore = true;
                })
            );
        }

        if (scopes.includes('users')) {
            searchPromises.push(
                this.searchUsers(query, filters, limit + 1, offset, actor).then(r => {
                    results.users = r.slice(0, limit);
                    results.totalCount += r.length;
                    if (r.length > limit) results.hasMore = true;
                })
            );
        }

        if (scopes.includes('articles')) {
            searchPromises.push(
                this.searchArticles(query, filters, limit + 1, offset, visibilities).then(r => {
                    results.articles = r.slice(0, limit);
                    results.totalCount += r.length;
                    if (r.length > limit) results.hasMore = true;
                })
            );
        }

        if (scopes.includes('hardware-requests')) {
            searchPromises.push(
                this.searchHardwareRequests(query, filters, limit + 1, offset, actor).then(r => {
                    results.hardwareRequests = r.slice(0, limit);
                    results.totalCount += r.length;
                    if (r.length > limit) results.hasMore = true;
                })
            );
        }

        await Promise.all(searchPromises);
        
        results.timing = Date.now() - startTime;
        this.logger.debug(`Search completed in ${results.timing}ms, found ${results.totalCount} results`);
        
        return results;
    }

    /**
     * Search tickets
     */
    private async searchTickets(
        query: string | undefined, 
        filters: SearchFilterDto, 
        limit: number,
        offset: number,
        actor: SearchActor,
    ): Promise<TicketSearchResult[]> {
        const qb = this.ticketRepo.createQueryBuilder('ticket')
            .leftJoinAndSelect('ticket.user', 'user')
            .leftJoinAndSelect('ticket.assignedTo', 'agent')
            .leftJoinAndSelect('user.department', 'department');
        this.applyTicketAccess(qb, actor);

        // Same rule as every ticket list: each word, in any order, as part of a word too.
        applyTicketSearch(qb, query);

        // Apply filters
        if (filters.dateRange) {
            qb.andWhere('ticket.createdAt BETWEEN :startDate AND :endDate', {
                startDate: new Date(filters.dateRange.start),
                endDate: new Date(filters.dateRange.end),
            });
        }

        if (filters.status?.length) {
            qb.andWhere('ticket.status IN (:...status)', { status: filters.status });
        }

        if (filters.priority?.length) {
            qb.andWhere('ticket.priority IN (:...priority)', { priority: filters.priority });
        }

        if (filters.assignedTo) {
            qb.andWhere('ticket.assignedToId = :assignedTo', { assignedTo: filters.assignedTo });
        }

        if (filters.department) {
            qb.andWhere('user.departmentId = :department', { department: filters.department });
        }

        if (filters.category) {
            qb.andWhere('ticket.category = :category', { category: filters.category });
        }

        if (filters.source) {
            qb.andWhere('ticket.source = :source', { source: filters.source });
        }

        // With a query, read a wider window newest-first, then put the best matches on top.
        const ranked = ticketSearchTokens(query).length > 0;
        qb.orderBy('ticket.createdAt', 'DESC')
          .skip(offset)
          .take(ranked ? Math.max(limit, RANK_WINDOW) : limit);

        const found = await qb.getMany();
        const tickets = ranked ? rankTickets(found, query as string).slice(0, limit) : found;

        return tickets.map(t => ({
            id: t.id,
            ticketNumber: t.ticketNumber,
            title: t.title,
            status: t.status,
            priority: t.priority,
            createdAt: t.createdAt,
            userName: t.user?.fullName,
            assignedToName: t.assignedTo?.fullName,
            category: t.category,
            source: t.source,
            highlight: query ? this.extractHighlight(t.description, query) : undefined,
        }));
    }

    /** Same visibility as the ticket lists: requesters see their own/joined tickets, staff their site + scope. */
    private applyTicketAccess(qb: SelectQueryBuilder<Ticket>, actor: SearchActor): void {
        hideUnsubmittedDrafts(qb, actor);
        if (actor.role === UserRole.USER) {
            qb.andWhere(
                '(ticket.userId = :searchUserId OR EXISTS (SELECT 1 FROM ticket_participants tp WHERE tp."ticketId" = ticket.id AND tp."userId" = :searchUserId))',
                { searchUserId: actor.userId },
            );
            return;
        }
        applySiteFilter(qb, actor.role, actor.siteId);
        applyServiceScopeFilter(qb, actor.role);
    }

    /** Site isolation for non-ticket entities (fail-closed when a site-locked actor has no site). */
    private applySiteScope(qb: SelectQueryBuilder<any>, alias: string, actor: SearchActor): void {
        const scope = resolveSiteScope(actor);
        if (scope.mode === 'all') return;
        if (scope.mode === 'none') {
            qb.andWhere('1 = 0');
            return;
        }
        qb.andWhere(`${alias}.siteId = :searchSiteId`, { searchSiteId: scope.siteId });
    }

    private applyHardwareAccess(qb: SelectQueryBuilder<HardwareRequest>, actor: SearchActor): void {
        if (actor.role === UserRole.USER) {
            qb.andWhere('hw.requesterId = :searchUserId', { searchUserId: actor.userId });
            return;
        }
        // Hardware requests are ICT work: staff of another service scope (HC) only see their own, like requesters.
        if (isOtherScopeStaff(actor.role)) {
            qb.andWhere('hw.requesterId = :searchUserId', { searchUserId: actor.userId });
            return;
        }
        this.applySiteScope(qb, 'hw', actor);
    }

    /**
     * Search users
     */
    private async searchUsers(
        query: string | undefined, 
        filters: SearchFilterDto, 
        limit: number,
        offset: number,
        actor: SearchActor,
    ): Promise<UserSearchResult[]> {
        // Requesters (and staff of a non-ICT scope) never browse the staff/user directory.
        if (actor.role === UserRole.USER || isOtherScopeStaff(actor.role)) return [];
        const qb = this.userRepo.createQueryBuilder('user')
            .leftJoinAndSelect('user.department', 'department');
        this.applySiteScope(qb, 'user', actor);

        // Each word must match the name, NIK, email, job title or department.
        ticketSearchTokens(query).forEach((token, index) => {
            const param = `userSearch${index}`;
            qb.andWhere(new Brackets((word) => {
                word.where(`user.fullName ILIKE :${param}`)
                    .orWhere(`user.employeeId ILIKE :${param}`)
                    .orWhere(`user.email ILIKE :${param}`)
                    .orWhere(`user.jobTitle ILIKE :${param}`)
                    .orWhere(`department.name ILIKE :${param}`);
            }), { [param]: containsPattern(token) });
        });

        if (filters.department) {
            qb.andWhere('user.departmentId = :department', { department: filters.department });
        }

        qb.orderBy('user.fullName', 'ASC')
          .skip(offset)
          .take(limit);

        const users = await qb.getMany();

        return users.map(u => ({
            id: u.id,
            fullName: u.fullName,
            email: u.email,
            employeeId: u.employeeId ?? undefined,
            department: u.department?.name,
            jobTitle: u.jobTitle,
            role: u.role,
            highlight: query ? this.extractHighlight(u.fullName + ' ' + u.email, query) : undefined,
        }));
    }

    /**
     * Search knowledge base articles
     */
    private async searchArticles(
        query: string | undefined,
        filters: SearchFilterDto,
        limit: number,
        offset: number,
        visibilities: ArticleVisibility[] = [ArticleVisibility.PUBLIC],
    ): Promise<ArticleSearchResult[]> {
        const qb = this.articleRepo.createQueryBuilder('article')
            .where('article.status = :status', { status: 'published' })
            .andWhere('article.visibility IN (:...visibilities)', { visibilities });

        ticketSearchTokens(query).forEach((token, index) => {
            const param = `articleSearch${index}`;
            qb.andWhere(new Brackets((word) => {
                word.where(`article.title ILIKE :${param}`).orWhere(`article.content ILIKE :${param}`);
            }), { [param]: containsPattern(token) });
        });

        if (filters.category) {
            qb.andWhere('article.category = :category', { category: filters.category });
        }

        if (filters.tags?.length) {
            // PostgreSQL array overlap check
            qb.andWhere('article.tags && ARRAY[:...tags]::varchar[]', { tags: filters.tags });
        }

        qb.orderBy('article.viewCount', 'DESC')
          .addOrderBy('article.createdAt', 'DESC')
          .skip(offset)
          .take(limit);

        const articles = await qb.getMany();

        return articles.map(a => ({
            id: a.id,
            title: a.title,
            category: a.category,
            tags: a.tags,
            viewCount: a.viewCount || 0,
            createdAt: a.createdAt,
            highlight: query ? this.extractHighlight(a.content, query) : undefined,
        }));
    }

    /**
     * Search hardware requests
     */
    private async searchHardwareRequests(
        query: string | undefined, 
        filters: SearchFilterDto, 
        limit: number,
        offset: number,
        actor: SearchActor,
    ): Promise<any[]> {
        const qb = this.hardwareRequestRepo.createQueryBuilder('hw')
            .leftJoinAndSelect('hw.requester', 'requester');
        this.applyHardwareAccess(qb, actor);

        if (query && query.trim()) {
            const searchTerm = `%${query.trim().toLowerCase()}%`;
            qb.andWhere(new Brackets(qb => {
                qb.where('LOWER(hw.requestNumber) LIKE :search', { search: searchTerm })
                  .orWhere('LOWER(hw.justification) LIKE :search', { search: searchTerm });
            }));
        }

        if (filters.status?.length) {
            qb.andWhere('hw.status IN (:...status)', { status: filters.status });
        }

        qb.orderBy('hw.createdAt', 'DESC')
          .skip(offset)
          .take(limit);

        const requests = await qb.getMany();

        return requests.map(r => ({
            id: r.id,
            ticketNumber: r.requestNumber,
            title: r.justification,
            status: r.status,
            budgetCategory: null,
            createdAt: r.createdAt,
            userName: r.requester?.fullName,
            highlight: query ? this.extractHighlight(r.justification, query) : undefined,
        }));
    }

    /**
     * Get search suggestions (autocomplete)
     */
    async getSuggestions(
        query: string,
        limit: number,
        visibilities: ArticleVisibility[],
        actor: SearchActor,
    ): Promise<SearchSuggestionDto[]> {
        if (!query || query.length < 2) return [];

        const cacheKey = `suggestions:${query.toLowerCase()}:${visibilities.join(',')}:${actorCacheKey(actor)}`;
        const cached = await this.cacheService.getAsync<SearchSuggestionDto[]>(cacheKey);
        if (cached) return cached;

        const searchTerm = `%${query.toLowerCase()}%`;
        const suggestions: SearchSuggestionDto[] = [];

        // Ticket numbers and titles
        const ticketQb = this.ticketRepo
            .createQueryBuilder('ticket')
            .select(['ticket.id', 'ticket.ticketNumber', 'ticket.title'])
            .where(new Brackets(b => {
                b.where('LOWER(ticket.ticketNumber) LIKE :search', { search: searchTerm })
                 .orWhere('LOWER(ticket.title) LIKE :search', { search: searchTerm });
            }));
        this.applyTicketAccess(ticketQb, actor);
        const tickets = await ticketQb.take(5).getMany();

        tickets.forEach(t => {
            suggestions.push({
                text: `${t.ticketNumber}: ${t.title}`,
                type: 'ticket',
                id: t.id,
            });
        });

        // User names
        const userQb = this.userRepo
            .createQueryBuilder('user')
            .select(['user.id', 'user.fullName', 'user.email'])
            .where('LOWER(user.fullName) LIKE :search', { search: searchTerm });
        this.applySiteScope(userQb, 'user', actor);
        const users = actor.role === UserRole.USER ? [] : await userQb.take(3).getMany();

        users.forEach(u => {
            suggestions.push({
                text: u.fullName,
                type: 'user',
                id: u.id,
            });
        });

        // Article titles
        const articles = await this.articleRepo
            .createQueryBuilder('article')
            .select(['article.id', 'article.title'])
            .where('article.status = :status', { status: 'published' })
            .andWhere('article.visibility IN (:...visibilities)', { visibilities })
            .andWhere('LOWER(article.title) LIKE :search', { search: searchTerm })
            .take(3)
            .getMany();

        articles.forEach(a => {
            suggestions.push({
                text: a.title,
                type: 'article',
                id: a.id,
            });
        });

        // Hardware Requests
        const hwQb = this.hardwareRequestRepo
            .createQueryBuilder('hw')
            .where(new Brackets(b => {
                b.where('LOWER(hw.requestNumber) LIKE :search', { search: searchTerm })
                 .orWhere('LOWER(hw.justification) LIKE :search', { search: searchTerm });
            }));
        this.applyHardwareAccess(hwQb, actor);
        const hwRequests = await hwQb.take(3).getMany();

        hwRequests.forEach(r => {
            suggestions.push({
                text: `${r.requestNumber}: ${r.justification?.slice(0, 50)}`,
                type: 'hardware-request',
                id: r.id,
            });
        });

        // Cache for 5 minutes
        await this.cacheService.setAsync(cacheKey, suggestions.slice(0, limit), 300);

        return suggestions.slice(0, limit);
    }

    /**
     * Get saved searches for a user
     */
    async getSavedSearches(userId: string): Promise<SavedSearch[]> {
        return this.savedSearchRepo.find({
            where: { userId },
            order: { useCount: 'DESC', updatedAt: 'DESC' },
        });
    }

    /**
     * Save a search
     */
    async saveSearch(
        userId: string, 
        name: string, 
        query: string | undefined,
        filters: SearchFilterDto,
        description?: string
    ): Promise<SavedSearch> {
        const savedSearch = this.savedSearchRepo.create({
            userId,
            name,
            description,
            query,
            filters,
        });
        return this.savedSearchRepo.save(savedSearch);
    }

    /**
     * Delete a saved search
     */
    async deleteSavedSearch(userId: string, searchId: string): Promise<boolean> {
        const result = await this.savedSearchRepo.delete({ id: searchId, userId });
        return (result.affected || 0) > 0;
    }

    /**
     * Increment saved search use count
     */
    async useSavedSearch(userId: string, searchId: string): Promise<SavedSearch | null> {
        const search = await this.savedSearchRepo.findOne({
            where: { id: searchId, userId },
        });
        
        if (search) {
            search.useCount++;
            return this.savedSearchRepo.save(search);
        }
        
        return null;
    }

    /**
     * Extract highlight snippet from text
     */
    private extractHighlight(text: string | undefined, query: string, maxLength = 150): string | undefined {
        if (!text || !query) return undefined;
        
        const lowerText = text.toLowerCase();
        const lowerQuery = query.toLowerCase();
        const index = lowerText.indexOf(lowerQuery);
        
        if (index === -1) {
            return text.length > maxLength ? text.slice(0, maxLength) + '...' : text;
        }
        
        const start = Math.max(0, index - 50);
        const end = Math.min(text.length, index + query.length + 100);
        
        let highlight = text.slice(start, end);
        
        if (start > 0) highlight = '...' + highlight;
        if (end < text.length) highlight = highlight + '...';
        
        return highlight;
    }

    /**
     * Get popular/recent search terms (for analytics)
     */
    async getPopularSearches(limit = 10): Promise<string[]> {
        const searches = await this.savedSearchRepo
            .createQueryBuilder('search')
            .select('search.query')
            .where('search.query IS NOT NULL')
            .groupBy('search.query')
            .orderBy('COUNT(*)', 'DESC')
            .addOrderBy('MAX(search.updatedAt)', 'DESC')
            .take(limit)
            .getRawMany();

        return searches.map(s => s.search_query).filter(Boolean);
    }
}
