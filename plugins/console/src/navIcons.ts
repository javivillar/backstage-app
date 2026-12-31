import type { SvgIconComponent } from '@mui/icons-material';
import RuleIcon from '@mui/icons-material/Rule';
import HowToRegIcon from '@mui/icons-material/HowToReg';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import AdminPanelSettingsIcon from '@mui/icons-material/AdminPanelSettings';
import AddBoxIcon from '@mui/icons-material/AddBox';
import CloudQueueIcon from '@mui/icons-material/CloudQueue';
import AddCircleIcon from '@mui/icons-material/AddCircle';
import ApiIcon from '@mui/icons-material/Api';
import AssignmentIcon from '@mui/icons-material/Assignment';
import AppsIcon from '@mui/icons-material/Apps';
import ArchitectureIcon from '@mui/icons-material/Architecture';
import IntegrationInstructionsIcon from '@mui/icons-material/IntegrationInstructions';
import CodeIcon from '@mui/icons-material/Code';
import ComputerIcon from '@mui/icons-material/Computer';
import DashboardIcon from '@mui/icons-material/Dashboard';
import DatasetIcon from '@mui/icons-material/Dataset';
import DescriptionIcon from '@mui/icons-material/Description';
import DnsIcon from '@mui/icons-material/Dns';
import EngineeringIcon from '@mui/icons-material/Engineering';
import BackupIcon from '@mui/icons-material/Backup';
import GridOnIcon from '@mui/icons-material/GridOn';
import ViewTimelineIcon from '@mui/icons-material/ViewTimeline';
import BadgeIcon from '@mui/icons-material/Badge';
import BusinessCenterIcon from '@mui/icons-material/BusinessCenter';
import SellIcon from '@mui/icons-material/Sell';
import SupportAgentIcon from '@mui/icons-material/SupportAgent';
import GradeIcon from '@mui/icons-material/Grade';
import GridViewIcon from '@mui/icons-material/GridView';
import GroupsIcon from '@mui/icons-material/Groups';
import HistoryIcon from '@mui/icons-material/History';
import HistoryEduIcon from '@mui/icons-material/HistoryEdu';
import Diversity3Icon from '@mui/icons-material/Diversity3';
import TerminalIcon from '@mui/icons-material/Terminal';
import WidgetsIcon from '@mui/icons-material/Widgets';
import HubIcon from '@mui/icons-material/Hub';
import InsightsIcon from '@mui/icons-material/Insights';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import KeyIcon from '@mui/icons-material/Key';
import LanIcon from '@mui/icons-material/Lan';
import LayersIcon from '@mui/icons-material/Layers';
import LightbulbIcon from '@mui/icons-material/Lightbulb';
import LocalPoliceIcon from '@mui/icons-material/LocalPolice';
import MapIcon from '@mui/icons-material/Map';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import MonitorHeartIcon from '@mui/icons-material/MonitorHeart';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import PaymentsIcon from '@mui/icons-material/Payments';
import RouterIcon from '@mui/icons-material/Router';
import SchemaIcon from '@mui/icons-material/Schema';
import ShieldIcon from '@mui/icons-material/Shield';
import StorageIcon from '@mui/icons-material/Storage';
import StorefrontIcon from '@mui/icons-material/Storefront';
import SecurityIcon from '@mui/icons-material/Security';
import SyncAltIcon from '@mui/icons-material/SyncAlt';
import VerifiedIcon from '@mui/icons-material/Verified';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';

/**
 * The icon of every entry of the console menus, by path (one place to change them: the proposal of the mock-up
 * "Console Menu Icons"). An entry without one shows no icon.
 */
export const NAV_ICONS: Record<string, SvgIconComponent> = {
  '/console/infrastructure/platform': LanIcon,
  '/console/infrastructure/marketplace': StorefrontIcon,
  '/console/infrastructure/programmes': AssignmentIcon,
  '/console/infrastructure/servers': DnsIcon,
  '/console/infrastructure/servers-admin': DnsIcon,
  '/console/cluster/servers': DnsIcon,
  '/console/infrastructure/interconnection': SyncAltIcon,
  '/console/infrastructure/gateways': SecurityIcon,
  '/console/infrastructure/changes': HistoryIcon,
  '/console/cluster/changes': HistoryIcon,
  '/console/changes': HistoryIcon,
  '/console/infrastructure': MapIcon,
  '/console/infrastructure/overview': DashboardIcon,
  '/console/your-clusters': GridViewIcon,
  '/console/infrastructure/vms': ComputerIcon,
  '/console/infrastructure/networks': RouterIcon,
  '/console/infrastructure/security-groups': LocalPoliceIcon,
  '/console/infrastructure/templates': DescriptionIcon,
  '/console/infrastructure/storage': StorageIcon,
  '/console/clusters': GridViewIcon,
  '/console/cluster': DashboardIcon,
  '/console/cluster/scale': OpenInFullIcon,
  '/console/network': HubIcon,
  '/console/applications': AppsIcon,
  '/console/storage': StorageIcon,
  '/console/cis-nodes': VerifiedUserIcon,
  '/console/cis-cluster': VerifiedIcon,
  '/console/images': LayersIcon,
  '/console/continuity': HistoryEduIcon,
  '/console': MenuBookIcon,
  '/console/create': AddCircleIcon,
  '/console/apis': ApiIcon,
  '/console/dependencies': AccountTreeIcon,
  '/console/docs': DescriptionIcon,
  '/console/quality': GradeIcon,
  '/console/costs': PaymentsIcon,
  '/console/prices': SellIcon,
  '/console/assistants': GroupsIcon,
  '/console/resolution-groups': Diversity3Icon,
  '/console/monitoring': MonitorHeartIcon,
  '/console/business-map': SchemaIcon,
  '/console/data-continuity': BackupIcon,
  '/console/continuity-navigator': AccountTreeIcon,
  '/console/frameworks': ViewTimelineIcon,
  '/console/heatmap': GridOnIcon,
  '/console/development/python-framework-app': TerminalIcon,
  '/console/development/spring-framework-app': WidgetsIcon,
  '/console/new-framework': AddCircleIcon,
  '/console/ide': IntegrationInstructionsIcon,
  '/console/paas': CloudQueueIcon,
  '/console/paas/new': AddBoxIcon,
  '/console/ops-assistant': EngineeringIcon,
  '/console/sec-assistant': ShieldIcon,
  '/console/functional-assistant': LightbulbIcon,
  '/console/architect-assistant': ArchitectureIcon,
  '/console/developer-assistant': CodeIcon,
  '/console/manage': AppsIcon,
  '/console/access-administration': AdminPanelSettingsIcon,
  '/console/access-requests': HowToRegIcon,
  '/console/control-evidence': FactCheckIcon,
  '/console/roles-permissions': RuleIcon,
  '/console/app/support': SupportAgentIcon,
  '/console/app/personnelsecurity': BadgeIcon,
  '/console/app/portfolio': BusinessCenterIcon,
  '/console/keycloak': KeyIcon,
  '/console/gravitee': ApiIcon,
  '/console/datahub': DatasetIcon,
  '/console/superset': InsightsIcon,
  '/console/grafana': DashboardIcon,
  '/console/camunda': AccountTreeIcon,
  '/console/seaweedfs': Inventory2Icon,
  '/console/alfresco': DescriptionIcon,
  '/console/activepieces': HubIcon,
};
