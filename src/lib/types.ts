export type StaffRole = 'admin' | 'manager' | 'staff';

export type StationStatus = 'available' | 'occupied' | 'maintenance' | 'disabled';

export type SessionStatus = 'active' | 'paused' | 'completed' | 'cancelled';

export type SessionType = 'paid' | 'free_reward';

export type BillingMode = 'fixed' | 'pay_as_you_play';

export type PaymentStatus = 'unpaid' | 'partial' | 'paid' | 'refunded';

export type PaymentMethod = 'cash' | 'upi' | 'card' | 'other';

export type BookingStatus =
  | 'pending'
  | 'confirmed'
  | 'rejected'
  | 'checked_in'
  | 'completed'
  | 'cancelled';

export type AlertLevel = 'normal' | 'warning' | 'critical' | 'expired';

export interface StaffProfile {
  staffId: string;
  userId: string;
  email: string;
  fullName: string;
  role: StaffRole;
  phone: string | null;
  isActive: boolean;
}

export interface GameCategory {
  id: string;
  name: string;
  slug: string;
  icon: string;
  description: string | null;
  sort_order: number;
  created_at: string;
}

export interface PricingRule {
  id: string;
  category_id: string;
  station_id: string | null;
  name: string;
  rate_30min: number;
  rate_60min: number;
  custom_hourly_rate: number | null;
  default_billing_mode: BillingMode;
  billing_increment_minutes: 15 | 30 | 60;
  offer_label: string | null;
  offer_discount_percent: number;
  is_active: number;
  created_at: string;
  updated_at: string;
  category_name?: string;
  station_name?: string | null;
}

export interface SessionRecord {
  id: string;
  session_code: string;
  group_booking_id: string | null;
  station_id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_mobile: string | null;
  player_count: number;
  session_type: SessionType;
  free_minutes_allocated: number;
  free_minutes_redeemed: number;
  booking_id: string | null;
  loyalty_credited: number;
  status: SessionStatus;
  billing_mode: BillingMode;
  billing_increment_minutes: 15 | 30 | 60;
  rate_30min: number;
  rate_60min: number;
  offer_discount_percent: number;
  planned_duration_minutes: number | null;
  started_at: string;
  expected_end_at: string | null;
  ended_at: string | null;
  paused_at: string | null;
  accumulated_paused_seconds: number;
  billable_minutes: number;
  base_amount: number;
  additional_charges: number;
  discount_amount: number;
  discount_reason: string | null;
  discount_authorized_by: string | null;
  final_amount: number;
  paid_amount: number;
  payment_status: PaymentStatus;
  notes: string | null;
  cancel_reason: string | null;
  started_by: string;
  ended_by: string | null;
  created_at: string;
  updated_at: string;
  // Joined display fields
  station_name?: string;
  station_code?: string;
  category_id?: string;
  category_name?: string;
  started_by_name?: string;
  ended_by_name?: string | null;
  customer_phone?: string | null;
}

export interface GamingStation {
  id: string;
  category_id: string;
  name: string;
  code: string;
  status: StationStatus;
  equipment_model: string | null;
  purchase_date: string | null;
  purchase_cost: number | null;
  notes: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  category_name: string;
  category_slug: string;
  category_icon: string;
  effective_pricing: PricingRule | null;
  active_session: SessionRecord | null;
}

export interface CustomerRecord {
  id: string;
  customer_code: string;
  full_name: string;
  mobile_number: string;
  notes: string | null;
  first_visit_at: string | null;
  last_visit_at: string | null;
  created_at: string;
  updated_at: string;
}

export type CustomerLoyaltyStatus = 'New' | 'Active' | 'Regular' | 'Reward Unlocked' | 'VIP';

export interface CustomerProfileSummary {
  id: string;
  customer_code: string;
  full_name: string;
  mobile_number: string;
  notes: string | null;
  has_online_account: boolean;
  total_gameplay_minutes: number;
  total_paid_minutes: number;
  total_free_minutes: number;
  total_visits: number;
  total_amount_spent: number;
  free_minutes_earned: number;
  free_minutes_used: number;
  free_minutes_reserved: number;
  remaining_free_minutes: number;
  current_month_key: string;
  loyalty_target_minutes: number;
  loyalty_reward_minutes: number;
  current_month_paid_minutes: number;
  current_month_milestones: number;
  loyalty_status: CustomerLoyaltyStatus;
  first_visit_at: string | null;
  last_visit_at: string | null;
  created_at: string;
}

export interface LoyaltyMonthlyProgressRecord {
  id: string;
  customer_id: string;
  month_key: string;
  paid_minutes: number;
  milestones_awarded: number;
  updated_at: string;
}

export interface LoyaltyRewardRecord {
  id: string;
  customer_id: string;
  month_key: string;
  milestone_index: number;
  milestone_key: string;
  qualifying_minutes: number;
  awarded_minutes: number;
  trigger_session_id: string | null;
  earned_at: string;
  created_at: string;
  customer_name?: string;
  customer_mobile?: string;
  customer_code?: string;
  trigger_session_code?: string | null;
}

export interface LoyaltyRedemptionRecord {
  id: string;
  customer_id: string;
  session_id: string;
  reserved_minutes: number;
  redeemed_minutes: number;
  status: 'reserved' | 'completed' | 'cancelled';
  redeemed_at: string;
  created_at: string;
  customer_name?: string;
  customer_mobile?: string;
  session_code?: string;
  station_name?: string;
}

export interface LoyaltyDashboardPayload {
  monthKey: string;
  monthLabel: string;
  targetMinutes: number;
  rewardMinutes: number;
  summary: {
    totalMembers: number;
    customersEarnedThisMonth: number;
    totalFreeMinutesIssued: number;
    totalFreeMinutesRedeemed: number;
    totalFreeMinutesRemaining: number;
  };
  customerProgress: Array<{
    customer_id: string;
    customer_code: string;
    full_name: string;
    mobile_number: string;
    monthly_paid_minutes: number;
    milestones_awarded: number;
    progress_percent: number;
    next_milestone_minutes: number;
    minutes_to_next: number;
    completed_this_month: boolean;
    free_minutes_earned_total: number;
    free_minutes_used_total: number;
    remaining_free_minutes: number;
    loyalty_status: CustomerLoyaltyStatus;
  }>;
  rewardHistory: Array<
    LoyaltyRewardRecord & {
      customer_free_earned: number;
      customer_free_redeemed: number;
      customer_free_remaining: number;
    }
  >;
  redemptionHistory: LoyaltyRedemptionRecord[];
}

export interface SessionEventRecord {
  id: string;
  session_id: string;
  event_type: string;
  payload_json: string | null;
  actor_staff_id: string | null;
  actor_name?: string | null;
  created_at: string;
}

export interface PaymentRecord {
  id: string;
  receipt_number: string;
  session_id: string;
  customer_id: string | null;
  amount: number;
  method: PaymentMethod;
  status: 'completed' | 'refunded';
  reference_note: string | null;
  received_by: string;
  received_by_name?: string;
  paid_at: string;
  created_at: string;
  session_code?: string;
  station_name?: string;
  customer_name?: string | null;
  customer_mobile?: string | null;
}

export interface BookingRecord {
  id: string;
  booking_code: string;
  show_up_by?: string;
  checked_in_at?: string;
  can_shift?: boolean;
  shift_count?: number;
  group_booking_id: string | null;
  station_id: string;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string | null;
  player_count: number;
  scheduled_start_at: string;
  scheduled_end_at: string;
  duration_minutes: number;
  estimated_price: number;
  status: BookingStatus;
  source: 'online' | 'admin';
  payment_status: 'unpaid' | 'partial' | 'paid' | 'free_reward';
  session_id: string | null;
  cancel_reason: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  station_name?: string;
  station_code?: string;
  category_name?: string;
  created_by_name?: string | null;
  customer_code?: string | null;
}

export interface CustomerDetailPayload {
  customer: CustomerProfileSummary;
  sessions: SessionRecord[];
  payments: PaymentRecord[];
  rewards: LoyaltyRewardRecord[];
  redemptions: LoyaltyRedemptionRecord[];
  monthlyProgress: LoyaltyMonthlyProgressRecord[];
  bookings: BookingRecord[];
}

export interface AvailabilitySlot {
  startIso: string;
  endIso: string;
  timeHHMM: string;
  label: string;
  available: boolean;
  continuousMinutes?: number;
  reason?: 'past' | 'booked' | 'occupied' | 'maintenance';
}

export interface PortalStation {
  id: string;
  name: string;
  code: string;
  status: StationStatus;
  category_name: string;
  equipment_model: string | null;
  rate_30min: number;
  rate_60min: number;
  offer_discount_percent: number;
  active_session_ends_at: string | null;
}

export interface PortalRewardsPayload {
  customer: CustomerProfileSummary;
  targetMinutes: number;
  rewardMinutes: number;
  monthKey: string;
  monthLabel: string;
  monthlyPaidMinutes: number;
  progressPercent: number;
  minutesRemainingToNextReward: number;
  milestonesUnlockedThisMonth: number;
  availableFreeMinutes: number;
  totalEarnedMinutes: number;
  totalRedeemedMinutes: number;
  rewards: LoyaltyRewardRecord[];
  redemptions: LoyaltyRedemptionRecord[];
  monthlyProgress: LoyaltyMonthlyProgressRecord[];
}

export interface ExpenseRecord {
  id: string;
  category: string;
  description: string;
  amount: number;
  payment_method: PaymentMethod;
  expense_date: string;
  notes: string | null;
  recorded_by: string;
  recorded_by_name?: string;
  created_at: string;
}

export interface MaintenanceRecord {
  id: string;
  station_id: string;
  issue_title: string;
  description: string | null;
  status: 'open' | 'in_progress' | 'completed';
  cost: number;
  technician: string | null;
  started_at: string;
  completed_at: string | null;
  recorded_by: string;
  created_at: string;
  station_name?: string;
  category_name?: string;
  recorded_by_name?: string;
}

export interface ActivityLogRecord {
  id: string;
  actor_staff_id: string | null;
  actor_name: string;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  metadata_json: string | null;
  created_at: string;
}

export interface DashboardNotification {
  id: string;
  type:
    | 'warning'
    | 'critical'
    | 'expired'
    | 'pending_payment'
    | 'maintenance'
    | 'booking'
    | 'loyalty_reward';
  title: string;
  message: string;
  stationId?: string;
  sessionId?: string;
  createdAt: string;
}

export interface TodaySummary {
  totalStations: number;
  occupiedStations: number;
  availableStations: number;
  maintenanceStations: number;
  activeSessionsCount: number;
  todayRevenue: number;
  todayCompletedSessions: number;
  avgSessionDurationMinutes: number;
  pendingPaymentsCount: number;
  pendingPaymentsAmount: number;
}

export interface BootstrapPayload {
  serverNow: string;
  staff: StaffProfile;
  settings: Record<string, string>;
  categories: GameCategory[];
  stations: GamingStation[];
  activeSessions: SessionRecord[];
  recentActivity: ActivityLogRecord[];
  recentSessions: SessionRecord[];
  todaySummary: TodaySummary;
  notifications: DashboardNotification[];
}

export interface LiveTimerMetrics {
  totalWallSeconds: number;
  totalPausedSeconds: number;
  billableElapsedSeconds: number;
  remainingSeconds: number | null;
  progressPercent: number;
  alertLevel: AlertLevel;
  estimatedEndAtIso: string | null;
  isPaused: boolean;
  isEnded: boolean;
}

export interface RentalCalculation {
  billableMinutes: number;
  plannedAmount: number;
  overtimeMinutes: number;
  overtimeAmount: number;
  offerDiscountAmount: number;
  baseAmount: number;
}

export interface CheckoutPreview {
  serverNow: string;
  session: SessionRecord;
  metrics: LiveTimerMetrics;
  calculation: RentalCalculation;
}

export interface ReceiptData {
  zoneName: string;
  zoneAddress: string;
  zonePhone: string;
  receiptNumber: string;
  issuedAt: string;
  session: SessionRecord;
  payments: PaymentRecord[];
}
