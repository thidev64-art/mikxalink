/**
 * État de joignabilité des routeurs observé par la synchronisation automatique (toutes les ~2 min).
 *
 * Tenu en mémoire : aucune lecture ni écriture Firestore par cycle. Sert à ne jamais vendre en ligne
 * un ticket qu'on ne pourra pas livrer : chez Mikxalink chaque ticket en ligne est créé sur le routeur
 * juste après le paiement, une offre n'est donc livrable que si son routeur répond.
 *
 * Un seul échec ne suffit pas (coupure passagère du tunnel) : le routeur n'est considéré hors ligne
 * qu'après ROUTER_OFFLINE_AFTER_FAILURES échecs consécutifs, et redevient disponible au premier succès.
 * Un routeur jamais observé (redémarrage du serveur) n'est pas considéré hors ligne.
 */
export const ROUTER_OFFLINE_AFTER_FAILURES = 2;

export interface RouterLivenessState {
  consecutiveFailures: number;
  lastSuccessAtMs: number | null;
  lastFailureAtMs: number | null;
}

export class RouterLivenessRegistry {
  private readonly states = new Map<string, RouterLivenessState>();

  private get(routerId: string): RouterLivenessState {
    let s = this.states.get(routerId);
    if (!s) {
      s = { consecutiveFailures: 0, lastSuccessAtMs: null, lastFailureAtMs: null };
      this.states.set(routerId, s);
    }
    return s;
  }

  /** Enregistre une réponse du routeur. Retourne vrai s'il était considéré hors ligne juste avant. */
  recordSuccess(routerId: string, atMs = Date.now()): boolean {
    const s = this.get(routerId);
    const wasOffline = s.consecutiveFailures >= ROUTER_OFFLINE_AFTER_FAILURES;
    s.consecutiveFailures = 0;
    s.lastSuccessAtMs = atMs;
    return wasOffline;
  }

  /** Enregistre un échec réel de connexion. Retourne vrai si le routeur vient de passer hors ligne. */
  recordFailure(routerId: string, atMs = Date.now()): boolean {
    const s = this.get(routerId);
    s.consecutiveFailures += 1;
    s.lastFailureAtMs = atMs;
    return s.consecutiveFailures === ROUTER_OFFLINE_AFTER_FAILURES;
  }

  isKnownOffline(routerId: string): boolean {
    const s = this.states.get(routerId);
    return Boolean(s && s.consecutiveFailures >= ROUTER_OFFLINE_AFTER_FAILURES);
  }

  getState(routerId: string): RouterLivenessState | null {
    const s = this.states.get(routerId);
    return s ? { ...s } : null;
  }

  clear(): void {
    this.states.clear();
  }
}

export const routerLiveness = new RouterLivenessRegistry();
