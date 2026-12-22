import {
    LayoutDashboard, User, Clock, Truck, Map as MapIcon, ClipboardList, Tag, TrendingDown, ArrowLeftRight, Boxes,
    Users, Briefcase, Warehouse, ExternalLink, Layers, Shield, Calculator, Lock, HardHat, Building2, ShieldCheck, MapPin, ArrowUpDown, ListOrdered, Package, Receipt, Fuel, FolderOpen, Wallet, CreditCard, Tags, PackageCheck, Ship, MapPinned, BellRing, Mic, MailCheck, CalendarCheck
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// The side nav's icons, shared by the desktop rail (features/salesShell/sideNav/CustomerSidebar.tsx) and
// the phone tab bar (PhoneTabBar.jsx). Pages, sections and who sees what live
// in src/utils/navPins.ts; only the icons are here. A page added there needs
// an icon added here.
export const ITEM_ICONS: Readonly<Record<string, LucideIcon>> = {
    dashboard: LayoutDashboard,
    customers: User,
    checkin: Clock,
    route_planner: MapIcon,
    holds: Lock,
    permits: HardHat,
    project_leads: Building2,
    team_files: FolderOpen,
    weekly_report: CalendarCheck,
    lost_sales: TrendingDown,
    delivery_schedule: Truck,
    daily_report: ClipboardList,
    payments: Wallet,
    pricelist: Tag,
    inventory_analysis: Boxes,
    crossover_sheet: ArrowLeftRight,
    users: Users,
    roles: ShieldCheck,
    locations: MapPin,
    visit_types: ListOrdered,
    resource_types: Package,
    nav_order: ArrowUpDown,
    freight: Receipt,
    fuel_man: Fuel,
    card_receipts: CreditCard,
    receipt_categories: Tags,
    team_location: MapPinned,
    send_notification: BellRing,
    email_log: MailCheck,
    voice_assistant: Mic,
    supplier_pos: PackageCheck,
    incoming_material: Ship,
    live_inventory: ExternalLink
};

export const SECTION_ICONS: Readonly<Record<string, LucideIcon>> = {
    home: LayoutDashboard,
    sales: Briefcase,
    operations: Warehouse,
    products: Layers,
    purchasing: PackageCheck,
    accounting: Calculator,
    admin: Shield
};
