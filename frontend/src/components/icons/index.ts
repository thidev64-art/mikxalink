import React from 'react';
import {
  LayoutDashboard,
  BarChart3,
  TrendingUp,
  Store,
  MapPin,
  Users,
  Receipt,
  Layers,
  Ticket,
  Calculator,
  Percent,
  Router as RouterIconLucide,
  Wifi,
  WifiOff,
  Settings,
  Bell,
  User,
  Search,
  Plus,
  Edit,
  Trash2,
  Eye,
  RotateCw,
  Clock,
  Phone,
  LogOut,
  Wallet,
  Download,
  Upload,
  Copy,
  Check,
  X,
  Filter,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  HelpCircle,
  Loader2,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ChevronUp,
  MoreVertical,
  MoreHorizontal,
  ArrowRight,
  ArrowLeft,
  ExternalLink,
  ShieldCheck,
  ShieldAlert,
  Menu,
} from 'lucide-react';

export interface IconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  className?: string;
  strokeWidth?: number;
}

// -------------------------------------------------------------
// MODULES & NAVIGATION TIKWIFI
// -------------------------------------------------------------
export const DashboardIcon = LayoutDashboard;
export const AnalyticsIcon = BarChart3;
export const TrendIcon = TrendingUp;
export const PosIcon = Store;
export const StoreIcon = Store;
export const WifiZoneIcon = MapPin;
export const VendorIcon = Users;
export const PlanIcon = Receipt;
export const BatchIcon = Layers;
export const LayersIcon = Layers;
export const TicketIcon = Ticket;
export const FinanceIcon = Calculator;
export const CommissionIcon = Percent;
export const RouterIcon = RouterIconLucide;
export const NetworkOnlineIcon = Wifi;
export const NetworkOfflineIcon = WifiOff;
export const SettingsIcon = Settings;
export const NotificationIcon = Bell;
export const ProfileIcon = User;
export const SearchIcon = Search;

// -------------------------------------------------------------
// ACTIONS CRUD & CONTEXTUELLES
// -------------------------------------------------------------
export const AddIcon = Plus;
export const PlusIcon = Plus;
export const EditIcon = Edit;
export const DeleteIcon = Trash2;
export const ViewIcon = Eye;
export const SyncIcon = RotateCw;
export const RefreshIcon = RotateCw;
export const DownloadIcon = Download;
export const UploadIcon = Upload;
export const CopyIcon = Copy;
export const CheckIcon = Check;
export const CloseIcon = X;
export const MenuIcon = Menu;
export const FilterIcon = Filter;
export const MoreVerticalIcon = MoreVertical;
export const MoreHorizontalIcon = MoreHorizontal;
export const ArrowRightIcon = ArrowRight;
export const ArrowLeftIcon = ArrowLeft;
export const ExternalLinkIcon = ExternalLink;
export const ChevronDownIcon = ChevronDown;
export const ChevronRightIcon = ChevronRight;
export const ChevronLeftIcon = ChevronLeft;
export const ChevronUpIcon = ChevronUp;
export const PhoneIcon = Phone;
export const MailIcon = Receipt;
export const LogOutIcon = LogOut;
export const ClockIcon = Clock;
export const CoinsIcon = Wallet;

// -------------------------------------------------------------
// ÉTATS DE SYSTÈME & STATUTS
// -------------------------------------------------------------
export const SuccessIcon = CheckCircle2;
export { CheckCircle2 };
export const WarningIcon = AlertTriangle;
export const ErrorIcon = AlertCircle;
export const AlertCircleIcon = AlertCircle;
export const InfoIcon = HelpCircle;
export const LoadingIcon = Loader2;
export const SecurityValidIcon = ShieldCheck;
export const SecurityAlertIcon = ShieldAlert;
