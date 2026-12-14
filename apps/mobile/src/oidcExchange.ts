import type { PublicUser } from "./types";

export interface OidcExchangePayload {
  serverUrl: string;
  token: string;
  user: PublicUser;
}

export interface OidcExchangeDeps {
  getServerUrl: () => Promise<string>;
  exchangeTicket: (
    serverUrl: string,
    ticket: string,
  ) => Promise<{ token: string; user: PublicUser }>;
  onAuthenticated: (payload: OidcExchangePayload) => Promise<void>;
  onExchangingChange: (exchanging: boolean) => void;
  onError: (message: string) => void;
  isMounted: () => boolean;
}

export interface OidcExchangeCoordinator {
  exchange: (rawTicket: string) => Promise<boolean>;
}

const MAX_HANDLED_TICKETS = 20;

/**
 * Coordinates one-time mobile OIDC ticket exchanges independently of React effect
 * lifecycles so clearing pending ticket state never aborts an in-flight login.
 */
export function createOidcExchangeCoordinator(deps: OidcExchangeDeps): OidcExchangeCoordinator {
  const inFlight = new Set<string>();
  const handled: string[] = [];
  const handledSet = new Set<string>();

  return {
    async exchange(rawTicket: string): Promise<boolean> {
      const ticket = rawTicket.trim();
      if (!ticket || inFlight.has(ticket) || handledSet.has(ticket)) {
        return false;
      }

      inFlight.add(ticket);
      handledSet.add(ticket);
      handled.push(ticket);
      if (handled.length > MAX_HANDLED_TICKETS) {
        const evicted = handled.shift();
        if (evicted !== undefined) {
          handledSet.delete(evicted);
        }
      }

      if (inFlight.size === 1 && deps.isMounted()) {
        deps.onExchangingChange(true);
      }

      try {
        const targetUrl = await deps.getServerUrl();
        const res = await deps.exchangeTicket(targetUrl, ticket);
        if (!deps.isMounted()) {
          return false;
        }
        await deps.onAuthenticated({ serverUrl: targetUrl, token: res.token, user: res.user });
        return true;
      } catch (err) {
        if (deps.isMounted()) {
          deps.onError(err instanceof Error ? err.message : "Ошибка завершения входа через SSO");
        }
        return false;
      } finally {
        inFlight.delete(ticket);
        if (inFlight.size === 0 && deps.isMounted()) {
          deps.onExchangingChange(false);
        }
      }
    },
  };
}
