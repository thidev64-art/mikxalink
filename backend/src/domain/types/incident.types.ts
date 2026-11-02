import { BaseDomainEntity } from './common';

export type IncidentCategory =
  | 'discrepancy'
  | 'network'
  | 'mikrotik'
  | 'vpn'
  | 'security'
  | 'sync';

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

export type IncidentStatus = 'open' | 'investigating' | 'resolved' | 'closed';

export interface IncidentEntity extends BaseDomainEntity {
  title: string;
  description: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  status: IncidentStatus;
  source: string; // ex: "discrepancy:LOT-1234", "mikrotik:ROUTER-01", "vpn:WGP-123"
  assignedTo: string | null; // Identifiant ou nom de l'administrateur en charge
  assignedAt: string | null;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
}
