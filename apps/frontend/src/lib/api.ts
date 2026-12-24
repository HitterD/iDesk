import axios, { AxiosError } from 'axios';
import { toast } from 'sonner';
import axiosRetry from 'axios-retry';
import { getErrorMessage, getErrorMessageFromStatus, resolveNetworkOrServerError } from './errorMessages';
import { shouldRetryRequest } from './retryPolicy';
import { singleFlightRefresh, SessionCoordinationUnavailableError } from './sessionCoordinator';
import { showApiErrorToast } from './toastDedupe';
import { errorCodeOf, LOGOUT_NOTICES, logoutReasonFromErrorCode, type LogoutReason } from './sessionEndReason';

declare module 'axios' {
    export interface AxiosRequestConfig {
        skipToast?: boolean;
        sessionGeneration?: number;
        skipSessionRefresh?: boolean;
    }
}

// Generate unique request ID for error correlation
const generateRequestId = (): string => {
    return `${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 9)}`;
};

const api = axios.create({
    baseURL: `${import.meta.env.VITE_API_URL || ''}/v1`,
    timeout: 30000, // Increased for file uploads
    withCredentials: true, // Enable HttpOnly cookie auth
});

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_PAYLOAD_TOO_LARGE = 413;

// === 4.4.2 Implement Retry with Exponential Backoff ===
// Dev request logging stays off under vitest: a test that leaves a request unmocked can make these
// logs fire after its file has finished, which vitest reports as an unhandled teardown error.
const logRequests = import.meta.env.DEV && import.meta.env.MODE !== 'test';
/** Bodies that carry a password never reach the console, not even in development. */
const CARRIES_PASSWORD = /\/auth\/|\/fulfill$|\/final-document\//;

axiosRetry(api, {
    retries: 3,
    retryDelay: axiosRetry.exponentialDelay,
    retryCondition: shouldRetryRequest,
    onRetry: (retryCount, error) => {
        if (logRequests) {
            console.warn(`Retry attempt ${retryCount} for ${error.config?.url}`);
        }
    },
});

// === Request Interceptor with Dev Logging ===
api.interceptors.request.use(
    (config) => {
        config.sessionGeneration ??= authHandlers.generation?.();
        // Generate and attach request ID for error correlation
        const requestId = generateRequestId();
        config.headers['X-Request-ID'] = requestId;
        (config as any).requestId = requestId;

        // Token is now in HttpOnly cookie - browser handles it automatically
        // No need to manually inject Authorization header

        // Add CSRF token for state-changing requests (POST, PUT, PATCH, DELETE)
        const stateChangingMethods = ['post', 'put', 'patch', 'delete'];
        const method = config.method?.toLowerCase();

        if (method && stateChangingMethods.includes(method)) {
            // Read CSRF token from cookie (set by /auth/csrf-token endpoint)
            const csrfToken = getCsrfTokenFromCookie();
            if (csrfToken) {
                config.headers['X-CSRF-TOKEN'] = csrfToken;
            }
        }

        // Dev-only request logging (4.4.1)
        if (logRequests) {
            console.group(`${config.method?.toUpperCase()} ${config.url} [${requestId}]`);
            if (config.params) console.log('Params:', config.params);
            if (config.data && !(config.data instanceof FormData) && !CARRIES_PASSWORD.test(config.url ?? '')) console.log('Data:', config.data);
            console.groupEnd();
        }

        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

/**
 * Read CSRF token from cookie
 */
function getCsrfTokenFromCookie(): string | null {
    const cookies = document.cookie.split(';');
    for (const cookie of cookies) {
        const [name, value] = cookie.trim().split('=');
        if (name === 'csrf-token') {
            return decodeURIComponent(value);
        }
    }
    return null;
}

export interface AuthHandlers {
    logout?: () => void;
    setExpiresAt?: (expiresAt: string | null) => void;
    isAuthenticated?: () => boolean;
    generation?: () => number;
    syncStorage?: () => void;
    applyRefresh?: (data: any) => void;
    session?: () => { user: unknown; expiresAt: string | null; sessionId: string | null; isAuthenticated: boolean; refreshRevision: number };
}

let authHandlers: AuthHandlers = {};

export const registerAuthHandlers = (handlers: AuthHandlers): void => {
    authHandlers = { ...authHandlers, ...handlers };
};

export function refreshSession(): Promise<import('axios').AxiosResponse> {
    const generation = authHandlers.generation?.() ?? 0;
    const initial = authHandlers.session?.();
    return singleFlightRefresh(generation, async () => {
        authHandlers.syncStorage?.();
        const current = authHandlers.session?.();
        if (generation !== (authHandlers.generation?.() ?? 0)) throw new Error('Session changed');
        if (initial?.isAuthenticated && current && current.refreshRevision > initial.refreshRevision) {
            return { data: { user: current.user, expiresAt: current.expiresAt } } as import('axios').AxiosResponse;
        }
        const response = await api.post('/auth/refresh');
        if (generation === (authHandlers.generation?.() ?? 0)) authHandlers.applyRefresh?.(response.data);
        return response;
    });
}

let hasRedirectedToLogin = false;

export function resetLoginRedirectState(): void {
    hasRedirectedToLogin = false;
}

function forceLogout(reason: LogoutReason = 'expired'): void {
    if (hasRedirectedToLogin) return;
    hasRedirectedToLogin = true;
    try {
        authHandlers.logout?.();
    } catch {
        try { localStorage.removeItem('auth-storage'); } catch {}
    }
    const pathname = window.location.pathname;
    if (pathname.startsWith('/login') || pathname.startsWith('/tv/') || pathname.startsWith('/feedback/')) {
        return;
    }
    const next = `${pathname}${window.location.search}${window.location.hash}`;
    const base = next && next !== '/login' ? `/login?next=${encodeURIComponent(next)}` : '/login';
    const target = base.includes('?') ? `${base}&reason=${reason}` : `${base}?reason=${reason}`;
    toast.error(reason === 'expired' ? getErrorMessage('SESSION_EXPIRED') : LOGOUT_NOTICES[reason].title);
    window.location.replace(target);
}

// Response Interceptor with Dev Logging and Auto-Refresh
api.interceptors.response.use(
    (response) => {
        // Dev-only response logging (4.4.1)
        if (logRequests) {
            console.log(`${response.config.method?.toUpperCase()} ${response.config.url} - ${response.status}`);
        }
        if (response.config?.url?.includes('/auth/login')) {
            resetLoginRedirectState();
        }
        // Keep local session expiry in sync when backend rotates tokens.
        const expiresAt: unknown = (response.data as Record<string, unknown> | undefined)?.expiresAt;
        if (typeof expiresAt === 'string' && response.config?.url?.includes('/auth/') &&
            response.config.sessionGeneration === authHandlers.generation?.()) {
            const iso = Date.parse(expiresAt) ? expiresAt : null;
            if (iso) authHandlers.setExpiresAt?.(iso);
        }
        return response;
    },
    async (error) => {
        const originalRequest = error.config;
        const { response } = error;

        // Dev-only error logging
        if (logRequests) {
            console.error(`${originalRequest?.method?.toUpperCase()} ${originalRequest?.url} - ${response?.status || 'Network Error'}`);
        }

        const isLoginRequest = originalRequest?.url?.includes('/auth/login');
        const isRefreshRequest = originalRequest?.url?.includes('/auth/refresh');
        const isLogoutRequest = originalRequest?.url?.includes('/auth/logout');

        // If user is already logged out or during logout request, avoid triggering refresh/forceLogout
        const isCurrentlyAuthenticated = authHandlers.isAuthenticated ? authHandlers.isAuthenticated() : true;

        if (response) {
            // Single 401 handler: try refresh once, otherwise force logout (no duplicate block).
            if (response.status === 401 && !isLoginRequest && !isRefreshRequest && !isLogoutRequest && isCurrentlyAuthenticated && !originalRequest?.skipSessionRefresh) {
                const generation = originalRequest.sessionGeneration;
                const isCurrent = () => generation === authHandlers.generation?.();
                if (!isCurrent()) return Promise.reject(error);
                if (originalRequest._retry) {
                    forceLogout();
                    return Promise.reject(error);
                }
                originalRequest._retry = true;

                try {
                    const refreshRes = await refreshSession();
                    if (!isCurrent()) return Promise.reject(error);
                    const nextExpiresAt: unknown = (refreshRes.data as Record<string, unknown> | undefined)?.expiresAt;
                    if (typeof nextExpiresAt === 'string') {
                        const iso = Date.parse(nextExpiresAt) ? nextExpiresAt : null;
                        if (iso) authHandlers.setExpiresAt?.(iso);
                    }
                    return api(originalRequest);
                } catch (refreshError) {
                    // A rate-limited refresh says nothing about the session; keep the user signed in.
                    if ((refreshError as AxiosError).response?.status === 401 && isCurrent()) {
                        forceLogout(logoutReasonFromErrorCode(errorCodeOf(refreshError)));
                    } else if (isCurrent()) {
                        showApiErrorToast(refreshError instanceof SessionCoordinationUnavailableError ? refreshError.message : 'Pembaruan sesi gagal sementara. Periksa koneksi dan coba lagi.');
                    }
                    return Promise.reject(refreshError);
                }
            }

            // Don't show toast for login/logout/refresh errors or when user is already logged out
            if (!isLoginRequest && !isLogoutRequest && !isRefreshRequest && isCurrentlyAuthenticated) {
                // Suppress toast for GET + 403: background read queries that fail due to missing page permission.
                const isGetRequest = originalRequest?.method?.toLowerCase() === 'get';
                const isForbidden = response.status === 403;

                if (isGetRequest && isForbidden) {
                    return Promise.reject(error);
                }

                const shouldSuppressToast = Boolean(
                    originalRequest?.skipToast ||
                    originalRequest?.url?.includes('/tv/') ||
                    (typeof window !== 'undefined' && window.location.pathname.startsWith('/tv'))
                );

                if (shouldSuppressToast) {
                    return Promise.reject(error);
                }

                // Use centralized error messages
                const errorCode = response.data?.errorCode || response.data?.code;
                const serverMessage = response.data?.message;
                
                // For 500 errors without explicit business code, use friendly Indonesian error
                let displayMessage: string;
                if (response.status === 500 && (!errorCode || errorCode === 'INTERNAL_ERROR')) {
                    displayMessage = getErrorMessage('SYS_001');
                } else if (response.status === HTTP_PAYLOAD_TOO_LARGE) {
                    // A proxy's 413 carries an HTML body, so there is no errorCode to map.
                    displayMessage = getErrorMessageFromStatus(HTTP_PAYLOAD_TOO_LARGE);
                } else {
                    displayMessage = getErrorMessage(errorCode, serverMessage);
                }
                showApiErrorToast(displayMessage);
            }
        } else if (!isLoginRequest) {
            // No response received (timeout, abort, network, server unreachable)
            const shouldSuppressToast = Boolean(
                originalRequest?.skipToast ||
                originalRequest?.url?.includes('/tv/') ||
                (typeof window !== 'undefined' && window.location.pathname.startsWith('/tv'))
            );

            if (!shouldSuppressToast) {
                const { message, isSilent } = resolveNetworkOrServerError(error);
                if (!isSilent && message) {
                    showApiErrorToast(message);
                }
            }
        }

        return Promise.reject(error);
    }
);

(api as any).resetLoginRedirectState = resetLoginRedirectState;
(api as any).registerAuthHandlers = registerAuthHandlers;

export default api;
