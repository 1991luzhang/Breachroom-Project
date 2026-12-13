import type { AcademyServerChallengeDefinition } from '../types';
import { AAA_TACACS_RADIUS_CHALLENGES } from './aaaTacacsRadius';
import { CLOUD_IAM_ZT_CHALLENGES } from './cloudIamZeroTrust';
import { DNS_TLS_PKI_CHALLENGES } from './dnsTlsPki';
import { FIREWALL_ACL_CHALLENGES } from './firewallAclSecurity';
import { K8S_CONTAINER_CHALLENGES } from './kubernetesContainerSecurity';
import { NETWORK_DEVICE_HARDENING_CHALLENGES } from './networkDeviceHardening';
import { ROUTING_BGP_CHALLENGES } from './routingBgpSecurity';
import { SYSLOG_SIEM_IR_CHALLENGES } from './syslogSiemIr';
import { VLAN_VRF_LAYER2_CHALLENGES } from './vlanVrfLayer2Security';
import { VULN_PATCH_CHALLENGES } from './vulnerabilityPatchManagement';

export const ALL_ACADEMY_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  ...AAA_TACACS_RADIUS_CHALLENGES,
  ...NETWORK_DEVICE_HARDENING_CHALLENGES,
  ...FIREWALL_ACL_CHALLENGES,
  ...VLAN_VRF_LAYER2_CHALLENGES,
  ...ROUTING_BGP_CHALLENGES,
  ...DNS_TLS_PKI_CHALLENGES,
  ...VULN_PATCH_CHALLENGES,
  ...SYSLOG_SIEM_IR_CHALLENGES,
  ...CLOUD_IAM_ZT_CHALLENGES,
  ...K8S_CONTAINER_CHALLENGES,
];
