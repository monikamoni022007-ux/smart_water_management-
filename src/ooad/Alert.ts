import { ActivityContext } from './Reading';

export type AlertRiskLevel = 'Normal' | 'Low Risk' | 'Medium Risk' | 'High Risk';
export type AlertStatus = 'Active' | 'Acknowledged' | 'Resolved';

export interface AlertProps {
  id: number;
  userId: number;
  date: string;
  riskLevel: AlertRiskLevel;
  ruleTriggered: string;
  reason: string;
  expectedLiters: number;
  expectedMinLiters?: number;
  expectedMaxLiters?: number;
  differenceLiters?: number;
  actualLiters: number;
  nightFlowLph: number;
  abnormalPattern?: string;
  activityContext?: ActivityContext;
  recommendedAction: string;
  status: AlertStatus;
  createdAt?: string;
}

export class Alert {
  public readonly id: number;
  public readonly userId: number;
  public readonly date: string;
  public readonly riskLevel: AlertRiskLevel;
  public readonly ruleTriggered: string;
  public readonly reason: string;
  public readonly expectedLiters: number;
  public readonly expectedMinLiters: number;
  public readonly expectedMaxLiters: number;
  public readonly differenceLiters: number;
  public readonly actualLiters: number;
  public readonly nightFlowLph: number;
  public readonly abnormalPattern: string;
  public readonly activityContext: ActivityContext;
  public readonly recommendedAction: string;
  public status: AlertStatus;
  public readonly createdAt: string;

  constructor(props: AlertProps) {
    this.id = props.id;
    this.userId = props.userId;
    this.date = props.date;
    this.riskLevel = props.riskLevel;
    this.ruleTriggered = props.ruleTriggered;
    this.reason = props.reason;
    this.expectedLiters = Number(props.expectedLiters);
    this.expectedMinLiters = Number(
      props.expectedMinLiters ?? Math.max(0, Number((this.expectedLiters * 0.85).toFixed(1)))
    );
    this.expectedMaxLiters = Number(
      props.expectedMaxLiters ?? Number((this.expectedLiters * 1.2).toFixed(1))
    );
    this.actualLiters = Number(props.actualLiters);
    this.differenceLiters = Number(
      props.differenceLiters ?? Number((this.actualLiters - this.expectedLiters).toFixed(1))
    );
    this.nightFlowLph = Number(props.nightFlowLph);
    this.abnormalPattern = props.abnormalPattern ?? props.ruleTriggered;
    this.activityContext = props.activityContext ?? '';
    this.recommendedAction = props.recommendedAction;
    this.status = props.status;
    this.createdAt = props.createdAt ?? new Date().toISOString();
  }

  public acknowledge(): void {
    if (this.status === 'Active') {
      this.status = 'Acknowledged';
    }
  }

  public resolve(): void {
    this.status = 'Resolved';
  }

  public toJSON() {
    return {
      id: this.id,
      userId: this.userId,
      date: this.date,
      riskLevel: this.riskLevel,
      ruleTriggered: this.ruleTriggered,
      reason: this.reason,
      expectedLiters: this.expectedLiters,
      expectedMinLiters: this.expectedMinLiters,
      expectedMaxLiters: this.expectedMaxLiters,
      differenceLiters: this.differenceLiters,
      actualLiters: this.actualLiters,
      nightFlowLph: this.nightFlowLph,
      abnormalPattern: this.abnormalPattern,
      activityContext: this.activityContext,
      recommendedAction: this.recommendedAction,
      status: this.status,
      createdAt: this.createdAt,
    };
  }
}

/**
 * Observer Pattern interface for components reacting to suspected leak alerts.
 */
export interface AlertObserver {
  update(alert: Alert): void;
}
