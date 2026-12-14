import type { AcademyServerChallengeDefinition } from '../types';

export const K8S_CONTAINER_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    challengeId: 'k8s-01',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-01',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 1,
    title: 'Privileged Pod With Root `hostPath: /` Mount Enabling Worker Node Escape',
    difficulty: 'Easy',
    severity: 'Critical',
    environment: 'Kubernetes Production Worker Node',
    estimatedMinutes: 10,
    tags: ['kubernetes', 'privileged-pod', 'hostpath', 'pod-security'],
    learningObjectives: [
      'Recognize immediate container-to-host breakout risks from elevated security contexts and root hostPath mounts',
      'Spot missing Pod Security Admission (`restricted` / `baseline`) enforcement on workloads',
      'Enforce `privileged: false`, `allowPrivilegeEscalation: false`, `runAsNonRoot: true`, and drop `ALL` capabilities',
    ],
    briefing:
      'Runtime EDR on worker node `node-wk-04` (`10.240.2.14`) flagged `/etc/shadow` access and SSH authorized_keys modification originating from container process `diag-agent` inside namespace `ops`.',
    objective:
      'Inspect the Kubernetes Pod manifest and node audit trail to pinpoint the container escape misconfigurations and select the Pod Security remediation.',
    evidence: [
      { id: 'ev-1', label: 'Kubernetes Manifest: diag-agent Pod (namespace: ops)',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'apiVersion: v1',
          'kind: Pod',
          'metadata:',
          '  name: diag-agent',
          '  namespace: ops',
          'spec:',
          '  hostPID: true',
          '  containers:',
          '  - name: agent',
          '    image: registry.corp.internal/ops/diag:1.2.0',
          '    securityContext:',
          '      privileged: true',
          '    volumeMounts:',
          '    - name: node-root',
          '      mountPath: /host',
          '  volumes:',
          '  - name: node-root',
          '    hostPath:',
          '      path: /',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Node Audit & Namespace Label Status (node-wk-04)',
        category: 'Host Telemetry',
        formatHint: 'text',
        sourceDevice: 'node-wk-04',
        content: [
          'auditd: process inside diag-agent ran `chroot /host /bin/sh` -> modified /etc/shadow & /root/.ssh/authorized_keys on node-wk-04',
          'Namespace ops labels: pod-security.kubernetes.io/enforce=NONE (privileged allowed)',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'Inspect `securityContext.privileged: true`, `hostPID: true`, and `volumes[].hostPath.path: /` in ev-1.',
      'Mounting host `/` at `/host` lets a container run `chroot /host` and control the underlying worker node completely.',
      'Remove `privileged: true`, `hostPID: true`, and `hostPath: /`, and enforce `pod-security.kubernetes.io/enforce: restricted` (or `baseline`) on the namespace.',
    ],
    investigationFields: [
      {
        id: 'dangerous_vol_path',
        label: 'Host Filesystem Path Mounted Into the Container',
        prompt: 'Enter the `volumes[].hostPath.path` value from ev-1.',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'escape_flag',
        label: 'SecurityContext Boolean Granting Full Host Kernel Capabilities',
        prompt: 'Enter the `securityContext` setting (`key: value`) enabling unrestricted container privilege.',
        type: 'short_text',
        weight: 35,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'pod_security_fixes',
        label: 'Required Pod Security & Node Containment Actions',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'drop_priv_hostpath', label: 'Delete `diag-agent`, cordon/replace compromised `node-wk-04`, and remove elevated container privileges, `hostPID`, and root `hostPath` mounts' },
          { id: 'enforce_psa_restricted', label: 'Enforce Kubernetes Pod Security Admission (`pod-security.kubernetes.io/enforce: restricted`) requiring `runAsNonRoot` and `allowPrivilegeEscalation: false`' },
          { id: 'keep_hostpath_readonly_only', label: 'Keep the root `hostPath` mount with `hostPID: true` and only rename `mountPath` to `/mnt/node`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'dangerous_vol_path',
        canonicalAnswer: '/',
        acceptedAlternatives: ['hostPath: /', '/host'],
        missedGuidance: 'Check `volumes.hostPath.path` in ev-1 (`/`).',
      },
      {
        fieldId: 'escape_flag',
        canonicalAnswer: 'privileged: true',
        acceptedAlternatives: ['privileged'],
        missedGuidance: 'Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'pod_security_fixes',
        canonicalAnswer: ['drop_priv_hostpath', 'enforce_psa_restricted'],
        missedGuidance: 'Remove `privileged`/`hostPID`/`hostPath`, replace compromised `node-wk-04`, and enforce Pod Security Admission (`restricted`).',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        dangerous_vol_path: '/',
        escape_flag: 'privileged: true',
        pod_security_fixes: ['drop_priv_hostpath', 'enforce_psa_restricted'],
      },
      incidentSummary:
        'Pod `diag-agent` in namespace `ops` ran with `privileged: true`, `hostPID: true`, and `hostPath: /`, allowing trivial node breakout via `chroot /host` on `node-wk-04` because Pod Security Admission was unset.',
      rootCause:
        'Unrestricted namespace admission permitted a privileged container with root host-filesystem mount.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'hostPID: true / privileged: true / hostPath: path: /', supportsConclusion: 'Grants unrestricted node filesystem & kernel control.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'chroot /host /bin/sh -> modified /etc/shadow', supportsConclusion: 'Proves node takeover occurred.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `diag-agent` Pod YAML spotting `privileged: true`, `hostPID: true`, and `hostPath: /`.',
        'Verify `ev-2` node audit confirming `chroot /host` modified host `/etc/shadow`.',
      ],
      containmentSteps: [
        'Cordon, drain, and terminate/rebuild `node-wk-04`, and delete `diag-agent`.',
      ],
      remediationSteps: [
        'Label namespaces with `pod-security.kubernetes.io/enforce: restricted` (or `baseline` for legacy exceptions) and enforce Kyverno/OPA policies blocking `hostPath` & `privileged`.',
      ],
      verificationSteps: [
        'Submit a test `privileged: true` pod to namespace `ops` and verify Kubernetes Pod Security Admission rejects it immediately.',
      ],
      keyTakeaways: [
        '`privileged: true` or `hostPath: /` effectively gives container workloads root on the underlying Kubernetes node.',
        'Always enforce Pod Security Admission (`restricted` default) across namespaces.',
      ],
      mitreTechniques: ['T1611 - Escape to Host'],
      references: [
        { title: 'Kubernetes Pod Security Standards (Restricted)', identifier: 'K8s PSS' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        dangerous_vol_path: '/',
        escape_flag: 'privileged',
        pod_security_fixes: ['drop_priv_hostpath', 'enforce_psa_restricted'],
      },
    ],
  },
  {
    challengeId: 'k8s-02',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-02',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 2,
    title: 'Over-Privileged Kubernetes RBAC Binding on Public Web Workload',
    difficulty: 'Easy',
    severity: 'Critical',
    environment: 'Kubernetes RBAC & API Server Audit',
    estimatedMinutes: 10,
    tags: ['kubernetes', 'rbac', 'privilege-escalation', 'least-privilege'],
    learningObjectives: [
      'Audit Kubernetes `ClusterRoleBinding` manifests for overly broad cluster-level administrative grants',
      'Trace API Server audit logs from compromised workload ServiceAccounts accessing cross-namespace `secrets`',
      'Replace `ClusterRoleBinding` with namespace-scoped least-privilege `Role` + `RoleBinding`',
    ],
    briefing:
      'Kubernetes API Server audit logs show ServiceAccount `sa-frontend` (namespace `web`) reading production database credentials inside namespace `payments` and `kube-system`. Audit the RBAC bindings.',
    objective:
      'Inspect the RBAC manifest and Kubernetes audit event to identify the excessive `ClusterRoleBinding` and remediate RBAC.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Kubernetes RBAC Manifest (frontend-debug-crb)',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'apiVersion: rbac.authorization.k8s.io/v1',
          'kind: ClusterRoleBinding',
          'metadata:',
          '  name: frontend-debug-crb',
          'subjects:',
          '- kind: ServiceAccount',
          '  name: sa-frontend',
          '  namespace: web',
          'roleRef:',
          '  kind: ClusterRole',
          '  name: cluster-admin',
          '  apiGroup: rbac.authorization.k8s.io',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Kubernetes API Server Audit Log',
        category: 'Cloud/Cluster Logs',
        formatHint: 'json',
        sourceDevice: 'k8s-api-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T12:04:19Z',
            verb: 'list',
            user: { username: 'system:serviceaccount:web:sa-frontend' },
            objectRef: { resource: 'secrets', namespace: 'payments' },
            sourceIPs: ['10.244.3.22'],
            responseStatus: { code: 200 },
          },
          null,
          2
        ),
      },
    ],
    topology: null,
    hints: [
      'Inspect `roleRef.name` inside the `ClusterRoleBinding` in ev-1: `sa-frontend` holds total administrative authority over EVERY namespace in the cluster.',
      'Notice in ev-2 that `system:serviceaccount:web:sa-frontend` listed `secrets` inside namespace `payments` (`200 OK`).',
      'Delete `ClusterRoleBinding frontend-debug-crb`, disable `automountServiceAccountToken: false` if the web frontend needs zero K8s API access (or scope to a minimal `Role` in `web`), and rotate all exposed `payments`/`kube-system` secrets.',
    ],
    investigationFields: [
      {
        id: 'overprivileged_binding',
        label: 'Excessive `ClusterRoleBinding` Name in ev-1',
        prompt: 'Enter `metadata.name` of the `ClusterRoleBinding`.',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'granted_cluster_role',
        label: 'Built-In ClusterRole Bound to sa-frontend',
        prompt: 'Enter `roleRef.name` granted to `sa-frontend`.',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'rbac_remediation',
        label: 'Required RBAC Containment & Remediation Controls',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'delete_crb_scope_sa', label: 'Delete the over-privileged `ClusterRoleBinding`; set `automountServiceAccountToken: false` on `sa-frontend` (or bind only minimal namespace `Role`)' },
          { id: 'rotate_cluster_secrets', label: 'Rotate all secrets in `payments` and `kube-system` (and isolate pod `10.244.3.22`)' },
          { id: 'change_to_view_crb', label: 'Keep cluster-wide `ClusterRoleBinding` and bind `edit` ClusterRole instead' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'overprivileged_binding',
        canonicalAnswer: 'frontend-debug-crb',
        acceptedAlternatives: ['clusterrolebinding/frontend-debug-crb'],
        acceptedPatterns: ['\\bfrontend-debug-crb\\b'],
        missedGuidance: 'Check `metadata.name` in ev-1.',
      },
      {
        fieldId: 'granted_cluster_role',
        canonicalAnswer: 'cluster-admin',
        acceptedAlternatives: ['ClusterRole/cluster-admin'],
        acceptedPatterns: ['\\bcluster-admin\\b'],
        missedGuidance: 'Check `roleRef.name` in ev-1.',
      },
      {
        fieldId: 'rbac_remediation',
        canonicalAnswer: ['delete_crb_scope_sa', 'rotate_cluster_secrets'],
        missedGuidance: 'Delete `frontend-debug-crb`, disable SA token automounting (or scope strictly), and rotate exposed cluster secrets.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        overprivileged_binding: 'frontend-debug-crb',
        granted_cluster_role: 'cluster-admin',
        rbac_remediation: ['delete_crb_scope_sa', 'rotate_cluster_secrets'],
      },
      incidentSummary:
        'A leftover `ClusterRoleBinding` (`frontend-debug-crb`) bound `system:serviceaccount:web:sa-frontend` to `cluster-admin`, enabling compromised web pod `10.244.3.22` to read all `secrets` in namespace `payments`.',
      rootCause:
        'Granting `cluster-admin` via a `ClusterRoleBinding` to an internet-facing application ServiceAccount violated least-privilege isolation.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'kind: ClusterRoleBinding / name: frontend-debug-crb / roleRef: cluster-admin', supportsConclusion: 'Grants full cluster takeover rights.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'sa-frontend list secrets namespace: payments -> 200', supportsConclusion: 'Proves cross-namespace secret theft.' },
      ],
      stepByStepWalkthrough: [
        'Inspect API audit event (ev-2) showing `sa-frontend` reading `payments` secrets.',
        'Trace permission back to `ClusterRoleBinding frontend-debug-crb` referencing `cluster-admin`.',
      ],
      containmentSteps: [
        'Run `kubectl delete clusterrolebinding frontend-debug-crb`, quarantine `10.244.3.22`, and rotate every Secret across `payments` and `kube-system`.',
      ],
      remediationSteps: [
        'Set `automountServiceAccountToken: false` on web pods that don’t call the K8s API, and audit RBAC bindings continuously via `kubescape`/Kyverno.',
      ],
      verificationSteps: [
        'Verify `kubectl auth can-i list secrets -n payments --as=system:serviceaccount:web:sa-frontend` returns `no`.',
      ],
      keyTakeaways: [
        'Never bind `cluster-admin` to application workloads, even temporarily for debugging.',
        'Web pods that do not manage Kubernetes resources should set `automountServiceAccountToken: false`.',
      ],
      mitreTechniques: ['T1552.007 - Container API', 'T1078 - Valid Accounts'],
      references: [
        { title: 'Kubernetes RBAC Good Practices', identifier: 'K8s RBAC' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        overprivileged_binding: 'frontend-debug-crb',
        granted_cluster_role: 'cluster-admin',
        rbac_remediation: ['delete_crb_scope_sa', 'rotate_cluster_secrets'],
      },
    ],
  },
  {
    challengeId: 'k8s-03',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-03',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 3,
    title: 'Exposed Kubelet API Enabling Unauthenticated Container Execution',
    difficulty: 'Easy',
    severity: 'Critical',
    environment: 'Self-Managed Kubernetes Worker Kubelet',
    estimatedMinutes: 10,
    tags: ['kubelet', 'anonymous-auth', '10250', 'cis-benchmark'],
    learningObjectives: [
      'Spot insecure kubelet authentication (`anonymous.enabled: true`) and authorization settings',
      'Recognize unauthenticated RCE risk via an exposed kubelet API `/run/` endpoint',
      'Enforce Webhook token/x509 client-CA authentication and `Webhook` authorization on kubelet',
    ],
    briefing:
      'Unauthorized container commands executed inside multiple pods on worker node `node-wk-09` (`10.240.1.19`) despite zero Kubernetes API Server `/exec` audit events. Inspection points directly to the node’s Kubelet port `10250`.',
    objective:
      'Review the kubelet config and node HTTP logs to identify why anonymous requests bypassed the API Server and fix kubelet security.',
    evidence: [
      {
        id: 'ev-1',
        label: 'node-wk-09 /var/lib/kubelet/config.yaml',
        category: 'Cluster Config',
        formatHint: 'yaml',
        sourceDevice: 'node-wk-09',
        content: [
          'apiVersion: kubelet.config.k8s.io/v1beta1',
          'kind: KubeletConfiguration',
          'authentication:',
          '  anonymous:',
          '    enabled: true',
          '  webhook:',
          '    enabled: false',
          'authorization:',
          '  mode: AlwaysAllow',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'node-wk-09 Kubelet HTTPS :10250 Access Log',
        category: 'Host Logs',
        formatHint: 'text',
        sourceDevice: 'node-wk-09',
        content: [
          '2026-12-10T15:11:02Z client=10.240.9.50 POST /run/payments/billing-api/app cmd="env | grep SECRET" -> 200 OK',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'Inspect `authentication.anonymous.enabled` and `authorization.mode` in `/var/lib/kubelet/config.yaml` (ev-1): combined, they allow ANY host reaching the kubelet HTTPS API port to execute commands inside pods via `/run/`.',
      'Notice in ev-2 that client `10.240.9.50` hit `POST /run/payments/billing-api/app` directly on `node-wk-09:10250`, bypassing K8s API Server auditing completely.',
      'Set `authentication.anonymous.enabled: false`, enable `x509.clientCAFile` + `webhook.enabled: true`, set `authorization.mode: Webhook`, and restrict port `10250` via host firewall strictly to control-plane API servers.',
    ],
    investigationFields: [
      {
        id: 'kubelet_port',
        label: 'Exposed Kubelet HTTPS API Protocol and Port',
        prompt: 'Provide the protocol and port serving `/run/` on node-wk-09.',
        type: 'port_protocol',
        weight: 30,
        required: true,
        placeholder: 'e.g., tcp/8443',
      },
      {
        id: 'insecure_authz_mode',
        label: 'Insecure Kubelet `authorization.mode` Setting',
        prompt: 'Enter the exact `authorization.mode` value in ev-1.',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'kubelet_fixes',
        label: 'CIS Benchmark Kubelet Hardening Controls',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'disable_anon_enable_webhook', label: 'Set `authentication.anonymous.enabled: false`, `x509.clientCAFile` / `webhook.enabled: true`, and `authorization.mode: Webhook`' },
          { id: 'firewall_10250', label: 'Restrict kubelet API port ingress at the host/VPC firewall strictly to Kubernetes control-plane API servers (and rotate exposed pod secrets)' },
          { id: 'open_10255_readonly', label: 'Keep `AlwaysAllow` and also enable read-only port `10255`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'kubelet_port',
        canonicalAnswer: 'tcp/10250',
        acceptedAlternatives: ['10250/tcp'],
        missedGuidance: 'Check the Kubelet API port in ev-2 (`10250`).',
      },
      {
        fieldId: 'insecure_authz_mode',
        canonicalAnswer: 'AlwaysAllow',
        acceptedAlternatives: ['mode: AlwaysAllow', 'authorization.mode: AlwaysAllow'],
        acceptedPatterns: ['\\bAlwaysAllow\\b'],
        missedGuidance: 'Check `authorization.mode` in `/var/lib/kubelet/config.yaml` (ev-1).',
      },
      {
        fieldId: 'kubelet_fixes',
        canonicalAnswer: ['disable_anon_enable_webhook', 'firewall_10250'],
        missedGuidance: 'Disable anonymous auth, switch `authorization.mode` to `Webhook` with `x509.clientCAFile`, and firewall `tcp/10250` to the control plane only.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        kubelet_port: 'tcp/10250',
        insecure_authz_mode: 'AlwaysAllow',
        kubelet_fixes: ['disable_anon_enable_webhook', 'firewall_10250'],
      },
      incidentSummary:
        'Kubelet on `node-wk-09` (`tcp/10250`) ran with `authentication.anonymous.enabled: true` and `authorization.mode: AlwaysAllow`, allowing `10.240.9.50` to run `/run/payments/billing-api/app` directly without API Server auth or audit logs.',
      rootCause:
        'Unauthenticated kubelet configuration bypassed RBAC and API Server auditing.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'anonymous.enabled: true / webhook.enabled: false / mode: AlwaysAllow', supportsConclusion: 'Permits unauthenticated requests to execute commands.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: '10.240.9.50 POST /run/payments/billing-api/app -> 200 OK', supportsConclusion: 'Proves direct unauthenticated kubelet exploitation.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `config.yaml` (ev-1) spotting `anonymous.enabled: true` + `AlwaysAllow`.',
        'Verify `POST /run/` on `:10250` executed `env | grep SECRET` inside `billing-api` (ev-2).',
      ],
      containmentSteps: [
        'Harden `/var/lib/kubelet/config.yaml` (`anonymous.enabled: false`, `mode: Webhook`, `clientCAFile`), restart kubelet, firewall `10250`, and rotate `payments` secrets.',
      ],
      remediationSteps: [
        'Enforce CIS Kubernetes Benchmark kubelet baselines via node provisioning IaC and continuous posture checks.',
      ],
      verificationSteps: [
        'Run `curl -k https://10.240.1.19:10250/pods` without a client cert and verify `401 Unauthorized`.',
      ],
      keyTakeaways: [
        'Never run kubelet with `AlwaysAllow` or `anonymous.enabled: true`—attackers bypass API Server RBAC and audit logging completely.',
      ],
      mitreTechniques: ['T1609 - Container Administration Command'],
      references: [
        { title: 'CIS Kubernetes Benchmark - Section 4.2 Kubelet', identifier: 'CIS K8s 4.2' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        kubelet_port: '10250/tcp',
        insecure_authz_mode: 'AlwaysAllow',
        kubelet_fixes: ['disable_anon_enable_webhook', 'firewall_10250'],
      },
    ],
  },
  {
    challengeId: 'k8s-04',
    incidentId: 'INC-ACA-K8S-04',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 4,
    title: 'Missing Kubernetes `NetworkPolicy` Allowing Web Pod Lateral Pivot to Redis & IMDS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Kubernetes Flat Pod Network (Calico/Cilium CNI)',
    estimatedMinutes: 15,
    tags: ['kubernetes', 'networkpolicy', 'microsegmentation', 'lateral-movement'],
    learningObjectives: [
      'Understand Kubernetes default "allow-all pod-to-pod" networking when zero `NetworkPolicy` objects match a pod',
      'Trace lateral east-west flows from a compromised DMZ pod (`web-cart`) to another namespace’s Redis and node IMDS',
      'Design default-deny ingress/egress `NetworkPolicy` manifests with explicit DNS & allow-listed backend rules',
    ],
    briefing:
      'Security monitoring detected `web-cart-6d9b` (`10.244.2.15`, namespace `storefront`) dumping unauthenticated Redis session keys from `redis-auth` (`10.244.8.20:6379`, namespace `cache`) and probing `169.254.169.254`. Inspect the cluster network configuration.',
    objective:
      'Examine the NetworkPolicy listing, Redis/CNI flow logs, and namespace metadata to diagnose the lateral exposure and design microsegmentation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'kubectl get networkpolicy --all-namespaces',
        category: 'Kubernetes Config',
        formatHint: 'text',
        sourceDevice: 'k8s-api-01',
        content: [
          'NAMESPACE   NAME                  POD-SELECTOR   AGE',
          'cache       allow-internal-only   <none>         # Wait: No resources found in cache or storefront namespaces!',
          'No resources found in storefront namespace.',
          'No resources found in cache namespace.',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'CNI / Hubble East-West Flow Telemetry',
        category: 'Network Telemetry',
        formatHint: 'json',
        sourceDevice: 'cni-flow',
        content: JSON.stringify(
          [
            { src_pod: 'storefront/web-cart-6d9b (10.244.2.15)', dst: 'cache/redis-auth-0 (10.244.8.20:6379)', action: 'FORWARDED' },
            { src_pod: 'storefront/web-cart-6d9b (10.244.2.15)', dst: '169.254.169.254:80', action: 'FORWARDED' },
          ],
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'Application Dependency Architecture Matrix',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'netops-docs',
        content: [
          'storefront/web-cart is ONLY allowed to talk to storefront/checkout-api (tcp/8080) and kube-dns (udp/53).',
          'cache/redis-auth may ONLY accept tcp/6379 from namespace `auth-svc` (never from `storefront`).',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Kubernetes cluster hosting storefront web pods, cache Redis pods, and worker node metadata service.',
      nodes: [
        { id: 'web', label: 'storefront/web-cart', type: 'endpoint', role: 'pod', zone: 'dmz', ipOrCidr: '10.244.2.15' },
        { id: 'redis', label: 'cache/redis-auth', type: 'server', role: 'database', zone: 'restricted', ipOrCidr: '10.244.8.20' },
        { id: 'imds', label: 'Node Metadata Service', type: 'cloud', role: 'service', zone: 'cloud', ipOrCidr: '169.254.169.254' },
      ],
      links: [
        { from: 'web', to: 'redis', label: 'Unfiltered TCP/6379' },
        { from: 'web', to: 'imds', label: 'Unfiltered HTTP :80' },
      ],
    },
    hints: [
      'In Kubernetes, pods are non-isolated (all ingress and egress allowed globally across namespaces) until at least one `NetworkPolicy` selects them.',
      'Because neither `storefront` nor `cache` has any `NetworkPolicy` (ev-1), `web-cart` freely reached `10.244.8.20:6379` AND `169.254.169.254` (ev-2).',
      'Deploy `default-deny-all` (`policyTypes: [Ingress, Egress]`, empty `podSelector: {}`) in both namespaces, explicitly allow `auth-svc -> cache/redis-auth:6379` + `web-cart -> checkout-api:8080` + DNS, and explicitly block `169.254.169.254/32` egress.',
    ],
    investigationFields: [
      {
        id: 'target_redis_port',
        label: 'Internal Database Protocol and Port Accessed Across Namespaces',
        prompt: 'Provide the protocol and port for `redis-auth` in ev-2/ev-3.',
        type: 'port_protocol',
        weight: 25,
        required: true,
        placeholder: 'e.g., tcp/8443',
      },
      {
        id: 'default_k8s_behavior',
        label: 'Default Kubernetes Pod Network Behavior Without Any NetworkPolicy',
        prompt: 'Why could `storefront/web-cart` reach `cache/redis-auth` and `169.254.169.254`?',
        type: 'single_select',
        weight: 30,
        required: true,
        options: [
          { id: 'flat_allow_all_default', label: 'Kubernetes pods are non-isolated by default (all cross-namespace ingress/egress permitted) until selected by a `NetworkPolicy`' },
          { id: 'namespaces_isolate_l3', label: 'Kubernetes namespaces automatically isolate L3/L4 network traffic between pods' },
          { id: 'coredns_routed_redis', label: 'CoreDNS forwarded port 6379 packets' },
        ],
      },
      {
        id: 'netpol_remediations',
        label: 'Required Kubernetes Microsegmentation Controls',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 45,
        required: true,
        options: [
          { id: 'default_deny_both', label: 'Create default-deny Ingress+Egress `NetworkPolicy` (`podSelector: {}`) in `storefront` and `cache` namespaces' },
          { id: 'explicit_allow_rules', label: 'Allow `cache/redis-auth:6379` ingress ONLY from `auth-svc`, and allow `storefront/web-cart` egress ONLY to `checkout-api:8080` + DNS (`53`)' },
          { id: 'block_imds_auth_redis', label: 'Block pod egress to `169.254.169.254/32` (plus enforce IMDSv2/hop=1) and enable Redis AUTH/TLS' },
          { id: 'allow_all_egress_storefront', label: 'Add `egress: [{}]` on `web-cart` so it can talk to any internal pod' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'target_redis_port',
        canonicalAnswer: 'tcp/6379',
        acceptedAlternatives: ['6379/tcp'],
        missedGuidance: 'Check `ev-2` and `ev-3` for `redis-auth` (`6379`).',
      },
      {
        fieldId: 'default_k8s_behavior',
        canonicalAnswer: 'flat_allow_all_default',
        missedGuidance: 'Kubernetes namespaces provide logical/RBAC grouping only—not L3/L4 network isolation—unless `NetworkPolicy` rules are enforced by a supporting CNI.',
      },
      {
        fieldId: 'netpol_remediations',
        canonicalAnswer: ['default_deny_both', 'explicit_allow_rules', 'block_imds_auth_redis'],
        missedGuidance: 'Apply default-deny Ingress/Egress policies, explicit allow rules for `auth-svc -> redis` and `web-cart -> checkout-api` + DNS, and block `169.254.169.254` + enable Redis auth.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        target_redis_port: 'tcp/6379',
        default_k8s_behavior: 'flat_allow_all_default',
        netpol_remediations: ['default_deny_both', 'explicit_allow_rules', 'block_imds_auth_redis'],
      },
      incidentSummary:
        'Because Kubernetes pods have unrestricted flat connectivity without `NetworkPolicy` objects, compromised `storefront/web-cart-6d9b` pivoted directly across namespaces to unauthenticated `cache/redis-auth-0` (`tcp/6379`) and node IMDS (`169.254.169.254`).',
      rootCause:
        'Missing default-deny `NetworkPolicy` rules across namespaces and unauthenticated in-cluster Redis.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'No resources found in storefront / cache namespaces', supportsConclusion: 'Zero NetworkPolicies deployed.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'web-cart-6d9b -> redis-auth-0:6379 FORWARDED & 169.254.169.254:80 FORWARDED', supportsConclusion: 'Confirms lateral pivot across flat pod network.' },
      ],
      stepByStepWalkthrough: [
        'Observe zero `NetworkPolicy` objects in `storefront` and `cache` (ev-1).',
        'Verify `web-cart` hitting `10.244.8.20:6379` and `169.254.169.254` in CNI flow logs (ev-2).',
      ],
      containmentSteps: [
        'Restart/quarantine compromised `web-cart-6d9b`, apply immediate default-deny `NetworkPolicy` in `cache` and `storefront`, and rotate Redis session keys.',
      ],
      remediationSteps: [
        'Roll out namespace default-deny Ingress+Egress policies with explicit allow-lists (`auth-svc -> redis:6379`, `web-cart -> checkout-api:8080`, DNS), block `169.254.169.254`, and enforce Redis ACL/TLS.',
      ],
      verificationSteps: [
        'Exec into a `storefront` test pod and confirm connections to `10.244.8.20:6379` and `169.254.169.254` time out/drop.',
      ],
      keyTakeaways: [
        'Kubernetes namespaces do NOT isolate pod network traffic by themselves.',
        'Always pair default-deny `NetworkPolicy` with explicit egress blocking of cloud IMDS (`169.254.169.254/32`).',
      ],
      mitreTechniques: ['T1021 - Remote Services', 'T1552.005 - Cloud Instance Metadata API'],
      references: [
        { title: 'Kubernetes Documentation - Network Policies', identifier: 'K8s NetworkPolicy' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        target_redis_port: '6379/tcp',
        default_k8s_behavior: 'flat_allow_all_default',
        netpol_remediations: ['default_deny_both', 'explicit_allow_rules', 'block_imds_auth_redis'],
      },
    ],
  },
  {
    challengeId: 'k8s-05',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-05',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 5,
    title: 'Automounted ServiceAccount Token & Broad Secret-List RBAC Allowing Credential Dump',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Kubernetes Workload Identity & Secrets Management',
    estimatedMinutes: 15,
    tags: ['kubernetes', 'serviceaccount', 'secrets', 'rbac'],
    learningObjectives: [
      'Spot unnecessary `automountServiceAccountToken` defaults exposing bearer JWTs inside containers',
      'Identify dangerous namespace-wide `verbs: ["get", "list"]` on `secrets` (`resourceNames` omitted)',
      'Scope RBAC with `resourceNames`, disable token automounting by default, and isolate Secrets',
    ],
    briefing:
      'A path-traversal bug inside `metrics-exporter` (namespace `billing`) allowed an external caller (`198.51.100.88`) to read the pod’s mounted ServiceAccount JWT bearer token and subsequently list every Secret in namespace `billing` (`stripe-live-key`, `pg-prod-pass`).',
    objective:
      'Analyze the Pod spec, ServiceAccount, RBAC Role, and API audit logs to identify all excessive token and RBAC permissions.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Pod & ServiceAccount Configuration (billing/metrics-exporter)',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'apiVersion: v1',
          'kind: ServiceAccount',
          'metadata:',
          '  name: sa-metrics',
          '  namespace: billing',
          '# automountServiceAccountToken omitted (defaults to true!)',
          '---',
          'apiVersion: rbac.authorization.k8s.io/v1',
          'kind: Role',
          'metadata:',
          '  name: metrics-reader',
          '  namespace: billing',
          'rules:',
          '- apiGroups: [""]',
          '  resources: ["secrets", "configmaps"]',
          '  verbs: ["get", "list", "watch"]',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Web App Path Traversal Access Log',
        category: 'Web Logs',
        formatHint: 'text',
        sourceDevice: 'metrics-exporter',
        content: [
          '13:10:04Z 198.51.100.88 GET /files?path=../../../../var/run/secrets/kubernetes.io/serviceaccount/token -> 200 OK',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Kubernetes API Server Audit Log (13:10:25Z)',
        category: 'Cluster Logs',
        formatHint: 'json',
        sourceDevice: 'k8s-api-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T13:10:25Z',
            verb: 'list',
            user: { username: 'system:serviceaccount:billing:sa-metrics' },
            sourceIPs: ['198.51.100.88'],
            objectRef: { resource: 'secrets', namespace: 'billing' },
            responseStatus: { code: 200 },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-4',
        label: 'Workload Design Review Note',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'metrics-exporter only reads local Prometheus metrics on localhost and does NOT call the Kubernetes API; secrets should be injected strictly as needed rather than listed cluster/namespace-wide.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External HTTP clients, web application pod, and Kubernetes API server.',
      nodes: [
        { id: 'ext', label: 'External Host', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '198.51.100.88' },
        { id: 'pod', label: 'billing/metrics-exporter', type: 'endpoint', role: 'pod', zone: 'dmz', ipOrCidr: '10.244.4.18' },
        { id: 'api', label: 'k8s-api-01', type: 'cloud', role: 'control-plane', zone: 'management', ipOrCidr: '10.240.0.10' },
      ],
      links: [
        { from: 'ext', to: 'pod', label: 'LFI /serviceaccount/token' },
        { from: 'ext', to: 'api', label: 'Bearer sa-metrics -> list secrets/billing' },
      ],
    },
    hints: [
      'Even when a pod does not use the Kubernetes API (ev-4), Kubernetes automatically mounts the ServiceAccount bearer token inside the container unless explicitly disabled on the ServiceAccount or Pod spec.',
      'Worse, `Role metrics-reader` granted `get, list, watch` on ALL `secrets` in `billing` with no `resourceNames` restriction, AND `k8s-api-01` accepted `sa-metrics` token calls from external IP `198.51.100.88` (ev-3).',
      'Set `automountServiceAccountToken: false`, remove `secrets` access from `metrics-reader`, fix the LFI bug, rotate all `billing` Secrets (`stripe-live-key`, `pg-prod-pass`), and restrict K8s API Server public exposure.',
    ],
    investigationFields: [
      {
        id: 'leaked_token_path',
        label: 'Container Path Where Kubernetes Mounted the ServiceAccount JWT',
        prompt: 'Enter the full filesystem path read via path traversal in ev-2.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'e.g., /path/to/affected/resource',
      },
      {
        id: 'sa_field_fix',
        label: 'Pod/ServiceAccount Setting to Stop Automatic Token Mounting',
        prompt: 'Provide the YAML field and value (`key: value`) that disables default ServiceAccount token mounting.',
        type: 'config_command',
        weight: 30,
        required: true,
        placeholder: 'Enter exact directive, key: value pair, or configuration line',
      },
      {
        id: 'k8s_fixes',
        label: 'Required Containment & Kubernetes Hardening Controls',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 45,
        required: true,
        options: [
          { id: 'rotate_secrets_patch_lfi', label: 'Rotate all `billing` Secrets (`stripe-live-key`, `pg-prod-pass`), invalidate `sa-metrics` tokens, and patch the `/files` path traversal bug' },
          { id: 'disable_automount_and_rbac', label: 'Disable automatic ServiceAccount token mounting on `sa-metrics` & pods, and remove `secrets` (`list`/`get`) from `metrics-reader`' },
          { id: 'restrict_api_server', label: 'Restrict Kubernetes API server network access from the public internet (private/VPN allow-list only)' },
          { id: 'grant_secrets_get_only', label: 'Keep `automountServiceAccountToken: true` and remove only `watch` from `metrics-reader`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'leaked_token_path',
        canonicalAnswer: '/var/run/secrets/kubernetes.io/serviceaccount/token',
        acceptedAlternatives: ['/run/secrets/kubernetes.io/serviceaccount/token'],
        acceptedPatterns: ['(?:/var)?/run/secrets/kubernetes\\.io/serviceaccount/token'],
        missedGuidance: 'Check the `path=` parameter in ev-2.',
      },
      {
        fieldId: 'sa_field_fix',
        canonicalAnswer: 'automountServiceAccountToken: false',
        acceptedPatterns: ['automountServiceAccountToken\\s*:\\s*false'],
        missedGuidance: 'Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition.',
      },
      {
        fieldId: 'k8s_fixes',
        canonicalAnswer: ['rotate_secrets_patch_lfi', 'disable_automount_and_rbac', 'restrict_api_server'],
        missedGuidance: 'Rotate exposed Secrets + patch LFI, disable SA token automount + strip `secrets` RBAC, and restrict K8s API Server exposure.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        leaked_token_path: '/var/run/secrets/kubernetes.io/serviceaccount/token',
        sa_field_fix: 'automountServiceAccountToken: false',
        k8s_fixes: ['rotate_secrets_patch_lfi', 'disable_automount_and_rbac', 'restrict_api_server'],
      },
      incidentSummary:
        'A path-traversal bug in `metrics-exporter` leaked `/var/run/secrets/kubernetes.io/serviceaccount/token` for `sa-metrics` to `198.51.100.88`. Because `Role metrics-reader` had unrestricted `list` on `secrets` in `billing` and the K8s API accepted external connections, all billing secrets were dumped.',
      rootCause:
        'Default `automountServiceAccountToken: true` on a workload needing zero K8s API access, combined with broad `secrets` list RBAC and internet-accessible K8s API endpoint.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'automountServiceAccountToken omitted / resources: ["secrets"] verbs: ["get", "list", "watch"]', supportsConclusion: 'Exposes JWT token inside pod with full namespace secret read rights.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'GET /files?path=../../../../var/run/secrets/kubernetes.io/serviceaccount/token', supportsConclusion: 'LFI leaked the ServiceAccount bearer token.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'sourceIPs: ["198.51.100.88"] / verb: list / resource: secrets', supportsConclusion: 'External attacker queried K8s API directly.' },
      ],
      stepByStepWalkthrough: [
        'Trace LFI request in ev-2 leaking the default automounted ServiceAccount JWT.',
        'Trace `198.51.100.88` using `sa-metrics` against `k8s-api-01` (ev-3) via broad `metrics-reader` RBAC (ev-1).',
      ],
      containmentSteps: [
        'Delete/recreate `sa-metrics` (revoking active tokens), rotate all `billing` Secrets, and take down/patch `metrics-exporter`.',
      ],
      remediationSteps: [
        'Default `automountServiceAccountToken: false` across workloads, remove unnecessary `secrets` RBAC (use `resourceNames` only if strictly needed), and place K8s control plane behind private/ZTNA allow-lists.',
      ],
      verificationSteps: [
        'Verify `ls /var/run/secrets/kubernetes.io` does not exist inside `metrics-exporter` and `198.51.100.88` cannot reach K8s API `:6443`.',
      ],
      keyTakeaways: [
        'An LFI vulnerability instantly becomes a Kubernetes RBAC pivot if `automountServiceAccountToken` is left enabled.',
        'Granting `list` on `secrets` without `resourceNames` exposes every secret in the namespace.',
      ],
      mitreTechniques: ['T1552.007 - Unsecured Credentials: Container API', 'T1190 - Exploit Public-Facing Application'],
      references: [
        { title: 'CIS Kubernetes Benchmark 5.1.6 - Automount ServiceAccount Tokens', identifier: 'CIS K8s 5.1.6' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        leaked_token_path: '/var/run/secrets/kubernetes.io/serviceaccount/token',
        sa_field_fix: 'automountServiceAccountToken: false',
        k8s_fixes: ['rotate_secrets_patch_lfi', 'disable_automount_and_rbac', 'restrict_api_server'],
      },
    ],
  },
  {
    challengeId: 'k8s-06',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-06',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 6,
    title: 'Dangerous Linux Capabilities & Host Network Namespace Exposure',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Kubernetes Network Telemetry Pod',
    estimatedMinutes: 15,
    tags: ['kubernetes', 'capabilities', 'hostnetwork', 'pod-security'],
    learningObjectives: [
      'Spot privilege escalation risks in Linux capabilities',
      'Understand why sharing the host network namespace exposes all node interface traffic and loopback services',
      'Enforce `capabilities.drop: ["ALL"]`, `runAsNonRoot: true`, and `allowPrivilegeEscalation: false`',
    ],
    briefing:
      'Security audit of deployment `net-probe` in namespace `telemetry` discovered the container capturing plaintext internal database credentials (`postgres://...`) off worker node `eth0` and mounting host cgroup filesystems despite `privileged: false`.',
    objective:
      'Analyze the Pod `securityContext` and node capture evidence to explain how non-`privileged` containers broke isolation and apply Restricted Pod Security.',
    evidence: [
      {
        id: 'ev-1',
        label: 'net-probe Deployment SecurityContext Snippet',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'spec:',
          '  hostNetwork: true',
          '  containers:',
          '  - name: probe',
          '    image: registry.corp.internal/telemetry/probe:2.0',
          '    securityContext:',
          '      privileged: false',
          '      allowPrivilegeEscalation: true',
          '      runAsUser: 0',
          '      capabilities:',
          '        add: ["SYS_ADMIN", "NET_RAW", "NET_ADMIN"]',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Runtime Telemetry & Syscall Audit (node-wk-02)',
        category: 'Host Telemetry',
        formatHint: 'text',
        sourceDevice: 'node-wk-02',
        content: [
          'Process `probe` (uid=0, cap_eff=CAP_SYS_ADMIN|CAP_NET_RAW) opened AF_PACKET raw socket on host interface eth0 (via hostNetwork: true).',
          'Captured local node Pod-to-Service traffic + mounted debugfs via CAP_SYS_ADMIN.',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Kubernetes Pod Security Standard (Restricted) Checklist',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Restricted Profile requires: hostNetwork=false, allowPrivilegeEscalation=false, runAsNonRoot=true, seccompProfile=RuntimeDefault, capabilities.drop=["ALL"].',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Cluster Traffic Encryption Audit',
        category: 'Network Telemetry',
        formatHint: 'text',
        sourceDevice: 'cni-audit',
        content: [
          'Pod-to-Pod Postgres traffic inside cluster was unencrypted TCP/5432 without service-mesh mTLS or TLS DB enforcement.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Worker node hosting application container pod alongside internal database network traffic.',
      nodes: [
        { id: 'probe', label: 'telemetry/net-probe', type: 'endpoint', role: 'pod', zone: 'internal', ipOrCidr: '10.240.2.12' },
        { id: 'node', label: 'node-wk-02 (eth0)', type: 'endpoint', role: 'host', zone: 'internal', ipOrCidr: '10.240.2.12' },
        { id: 'db', label: 'Postgres Service', type: 'server', role: 'database', zone: 'restricted', ipOrCidr: '10.244.6.40' },
      ],
      links: [
        { from: 'probe', to: 'node', label: 'hostNetwork + CAP_NET_RAW + SYS_ADMIN' },
        { from: 'node', to: 'db', label: 'Sniffed Plaintext TCP/5432' },
      ],
    },
    hints: [
      'Setting `privileged: false` does NOT make a pod safe if high-risk Linux capabilities (`capabilities.add`), `runAsUser: 0`, and host network namespace sharing remain enabled in ev-1.',
      'With `hostNetwork: true` + `NET_RAW`, `probe` sniffed unencrypted cluster traffic directly on `node-wk-02` `eth0`, and `SYS_ADMIN` permits cgroup/mount escapes.',
      'Drop `["ALL"]` capabilities, disable `hostNetwork`, set `allowPrivilegeEscalation: false` + `runAsNonRoot: true` + `RuntimeDefault` seccomp, AND encrypt in-cluster DB/mesh traffic with TLS/mTLS.',
    ],
    investigationFields: [
      {
        id: 'near_root_cap',
        label: 'Linux Capability Granting Near-Equivalent Root/Escape Power',
        prompt: 'Which added capability in ev-1 is notorious for enabling container filesystem/cgroup escapes?',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'host_sharing_field',
        label: 'Pod Spec Field Exposing Host Node Network Interfaces (`eth0`)',
        prompt: 'Provide the Pod spec line (`key: value`) sharing the host network namespace.',
        type: 'config_command',
        weight: 25,
        required: true,
        placeholder: 'Enter exact directive, key: value pair, or configuration line',
      },
      {
        id: 'cap_drop_syntax',
        label: 'Required Pod Security Standard `capabilities.drop` Setting',
        prompt: 'What value must `securityContext.capabilities.drop` include under the Restricted profile?',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'hardening_controls',
        label: 'Required Container & Cluster Traffic Hardening Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'enforce_pss_restricted', label: 'Drop all Linux capabilities (`ALL`), disable host network sharing, set `allowPrivilegeEscalation: false`, `runAsNonRoot: true`, and `seccompProfile: RuntimeDefault`' },
          { id: 'encrypt_cluster_tls', label: 'Enforce TLS/mTLS (DB SSL + service mesh/WireGuard CNI encryption) for pod-to-DB traffic and rotate exposed Postgres credentials' },
          { id: 'keep_net_raw_drop_sys', label: 'Keep `NET_RAW`, host network sharing, and `runAsUser: 0` since `privileged` is `false`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'near_root_cap',
        canonicalAnswer: 'SYS_ADMIN',
        acceptedAlternatives: ['CAP_SYS_ADMIN'],
        missedGuidance: 'Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'host_sharing_field',
        canonicalAnswer: 'hostNetwork: true',
        acceptedPatterns: ['hostNetwork\\s*:\\s*true'],
        missedGuidance: 'Check `spec.hostNetwork` in ev-1.',
      },
      {
        fieldId: 'cap_drop_syntax',
        canonicalAnswer: 'ALL',
        acceptedAlternatives: ['["ALL"]', 'drop: ["ALL"]'],
        missedGuidance: 'Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'hardening_controls',
        canonicalAnswer: ['enforce_pss_restricted', 'encrypt_cluster_tls'],
        missedGuidance: 'Apply full Restricted PSS settings (`drop ALL`, no `hostNetwork`, `runAsNonRoot`, `allowPrivilegeEscalation: false`, seccomp) and encrypt internal cluster/DB traffic + rotate leaked Postgres creds.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        near_root_cap: 'SYS_ADMIN',
        host_sharing_field: 'hostNetwork: true',
        cap_drop_syntax: 'ALL',
        hardening_controls: ['enforce_pss_restricted', 'encrypt_cluster_tls'],
      },
      incidentSummary:
        'Even with `privileged: false`, `telemetry/net-probe` ran as `uid=0` with `hostNetwork: true` and `SYS_ADMIN`/`NET_RAW`/`NET_ADMIN`, allowing raw packet sniffing of unencrypted Postgres traffic on `node-wk-02` `eth0` and debugfs/mount abuse.',
      rootCause:
        'Permitting `hostNetwork: true`, `allowPrivilegeEscalation: true`, root UID 0, and high-risk Linux capabilities (`SYS_ADMIN`, `NET_RAW`) alongside unencrypted cluster DB connections.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'hostNetwork: true / runAsUser: 0 / add: ["SYS_ADMIN", "NET_RAW", "NET_ADMIN"]', supportsConclusion: 'Grants host network visibility and escape capabilities.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'opened AF_PACKET raw socket on host eth0 / mounted debugfs', supportsConclusion: 'Demonstrates active sniffing and capability abuse.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `securityContext` (ev-1) noticing `SYS_ADMIN`, `NET_RAW`, `runAsUser: 0`, and `hostNetwork: true`.',
        'Verify ev-2 and ev-4 confirming raw socket sniffing captured plaintext `TCP/5432` Postgres creds.',
      ],
      containmentSteps: [
        'Terminate/replace `net-probe` and immediately rotate the sniffed Postgres credentials.',
      ],
      remediationSteps: [
        'Enforce Pod Security `restricted` (`drop: ["ALL"]`, `runAsNonRoot: true`, `allowPrivilegeEscalation: false`, `RuntimeDefault` seccomp, no `hostNetwork`) and mandate TLS/mTLS on all database & pod traffic.',
      ],
      verificationSteps: [
        'Confirm `net-probe` fails admission with `SYS_ADMIN`/`hostNetwork` and verify Postgres enforces `sslmode=verify-full`.',
      ],
      keyTakeaways: [
        '`privileged: false` is NOT enough—`CAP_SYS_ADMIN` and `hostNetwork: true` both break strong container isolation.',
        'Always encrypt sensitive intra-cluster database traffic with TLS/mTLS.',
      ],
      mitreTechniques: ['T1040 - Network Sniffing', 'T1611 - Escape to Host'],
      references: [
        { title: 'Kubernetes Pod Security Standards (Restricted)', identifier: 'K8s PSS' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        near_root_cap: 'CAP_SYS_ADMIN',
        host_sharing_field: 'hostNetwork: true',
        cap_drop_syntax: '["ALL"]',
        hardening_controls: ['enforce_pss_restricted', 'encrypt_cluster_tls'],
      },
    ],
  },
  {
    challengeId: 'k8s-07',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-07',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 7,
    title: 'RBAC Privilege Escalation via `pods/create` Mounting Privileged ServiceAccount & Secrets',
    difficulty: 'Hard',
    severity: 'Critical',
    environment: 'Kubernetes Multi-Service Namespace RBAC',
    estimatedMinutes: 20,
    tags: ['kubernetes', 'rbac-escalation', 'pods-create', 'pods-exec'],
    learningObjectives: [
      'Recognize indirect Kubernetes RBAC escalation vectors (`pods: create` and `pods/exec: create`)',
      'Explain how `pods: create` lets a principal mount any Secret or ServiceAccount in the same namespace even without `secrets: get` permission',
      'Separate sensitive ServiceAccounts/Secrets into isolated namespaces and remove `pods/exec` + unrestricted `pods: create` from CI roles',
    ],
    briefing:
      'CI deployer `sa-ci-staging` in namespace `prod-payments` was intentionally denied `secrets` permissions in RBAC. Yet API Server audit logs show it accessed a critical production database Secret via a newly spawned pod `debug-helper-99`. Investigate how.',
    objective:
      'Correlate the RBAC Role, pod creation audit event, and namespace secret layout to expose the indirect RBAC escalation path.',
    evidence: [
      {
        id: 'ev-1',
        label: 'RBAC Role: ci-pod-operator (namespace: prod-payments)',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'apiVersion: rbac.authorization.k8s.io/v1',
          'kind: Role',
          'metadata:',
          '  name: ci-pod-operator',
          '  namespace: prod-payments',
          'rules:',
          '- apiGroups: [""]',
          '  resources: ["pods", "pods/exec"]',
          '  verbs: ["get", "list", "create"]',
          '# Explicitly NO access to resources: ["secrets"]!',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'API Server Audit: Pod Created by sa-ci-staging',
        category: 'Cluster Logs',
        formatHint: 'json',
        sourceDevice: 'k8s-api-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T17:12:04Z',
            verb: 'create',
            user: { username: 'system:serviceaccount:prod-payments:sa-ci-staging' },
            objectRef: { resource: 'pods', namespace: 'prod-payments', name: 'debug-helper-99' },
            requestObject_summary: {
              serviceAccountName: 'sa-payment-admin',
              envFrom_secretRef: 'prod-db-master-secret',
              command: ['sleep', '3600'],
            },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'API Server Audit: Exec Into debug-helper-99 (17:12:15Z)',
        category: 'Cluster Logs',
        formatHint: 'text',
        sourceDevice: 'k8s-api-01',
        content: [
          '17:12:15Z verb=create resource=pods/exec name=debug-helper-99 user=system:serviceaccount:prod-payments:sa-ci-staging cmd="env; cat /var/run/secrets/kubernetes.io/serviceaccount/token"',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'sa-payment-admin RBAC Privileges in prod-payments',
        category: 'Kubernetes Config',
        formatHint: 'text',
        sourceDevice: 'k8s-api-01',
        content: [
          'ServiceAccount sa-payment-admin holds ClusterRole `cluster-secret-kms-reader` + full admin inside prod-payments.',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Admission Policy Check',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'kyverno-01',
        content: [
          'No admission policy forbids direct bare Pod creation (only Deployments allowed should be policy) or restricts `serviceAccountName` / `secretRef` usage.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'CI/CD automation ServiceAccount interacting with Kubernetes API server and namespace workloads/secrets.',
      nodes: [
        { id: 'ci', label: 'sa-ci-staging', type: 'server', role: 'identity', zone: 'internal', ipOrCidr: '10.244.1.10' },
        { id: 'api', label: 'k8s-api-01', type: 'cloud', role: 'control-plane', zone: 'management', ipOrCidr: '10.240.0.10' },
        { id: 'pod', label: 'Pod debug-helper-99', type: 'endpoint', role: 'pod', zone: 'restricted', ipOrCidr: '10.244.9.99' },
      ],
      links: [
        { from: 'ci', to: 'api', label: 'create pods + pods/exec' },
        { from: 'api', to: 'pod', label: 'Mounted sa-payment-admin + prod-db-master-secret' },
      ],
    },
    hints: [
      'In Kubernetes, `pods: create` in a namespace lets a user mount ANY Secret and assume ANY `serviceAccountName` inside that namespace into a pod, and `pods/exec` (or reading pod logs) lets them extract it!',
      'Look at ev-2 and ev-3: `sa-ci-staging` launched `debug-helper-99` with `serviceAccountName: sa-payment-admin` and `secretRef: prod-db-master-secret`, then ran `pods/exec` (`env; cat .../token`)!',
      'Remove `pods: create` and `pods/exec` from CI in production (use GitOps controllers deploying pre-approved manifests), isolate sensitive admin secrets/SAs into separate namespaces, and rotate `prod-db-master-secret` + `sa-payment-admin` tokens.',
    ],
    investigationFields: [
      {
        id: 'escalation_verbs',
        label: 'RBAC Resources Allowing Indirect Secret & SA Theft Without `secrets` Access',
        prompt: 'Identify the two Kubernetes pod-related resources/subresources in the CI Role that enabled credential access without direct Secret read permissions.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'impersonated_sa',
        label: 'Higher-Privilege ServiceAccount Mounted Into debug-helper-99',
        prompt: 'Enter the `serviceAccountName` specified in ev-2.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'stolen_secret_name',
        label: 'Database Secret Mounted Into the Rogue Pod',
        prompt: 'Enter `envFrom_secretRef` from ev-2.',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'rbac_hardening',
        label: 'Required Containment & Kubernetes RBAC Fixes',
        prompt: 'Select all required actions.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'remove_pods_create_exec', label: 'Revoke `pods: create` and `pods/exec` from `sa-ci-staging` in production (use GitOps with signed/reviewed manifests)' },
          { id: 'rotate_db_and_sa', label: 'Delete `debug-helper-99`, rotate the exposed database secret, revoke/recreate the impersonated admin ServiceAccount, and audit downstream KMS access' },
          { id: 'isolate_ns_and_admission', label: 'Separate staging CI / helper workloads from `prod-payments` namespaces and enforce admission rules restricting `serviceAccountName` & `secretRef`' },
          { id: 'remove_pods_get_only', label: 'Remove only `pods: get` while leaving `pods: create` and `pods/exec: create` active' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'escalation_verbs',
        canonicalAnswer: 'pods and pods/exec',
        acceptedAlternatives: ['pods, pods/exec', 'pods/create and pods/exec', 'pods + pods/exec'],
        acceptedPatterns: ['pods.*pods/exec'],
        missedGuidance: 'Check `resources: ["pods", "pods/exec"]` in ev-1.',
      },
      {
        fieldId: 'impersonated_sa',
        canonicalAnswer: 'sa-payment-admin',
        acceptedAlternatives: ['system:serviceaccount:prod-payments:sa-payment-admin'],
        acceptedPatterns: ['\\bsa-payment-admin\\b'],
        missedGuidance: 'Check `requestObject_summary.serviceAccountName` in ev-2.',
      },
      {
        fieldId: 'stolen_secret_name',
        canonicalAnswer: 'prod-db-master-secret',
        acceptedAlternatives: ['secret/prod-db-master-secret'],
        acceptedPatterns: ['\\bprod-db-master-secret\\b'],
        missedGuidance: 'Check `envFrom_secretRef` in ev-2.',
      },
      {
        fieldId: 'rbac_hardening',
        canonicalAnswer: ['remove_pods_create_exec', 'rotate_db_and_sa', 'isolate_ns_and_admission'],
        missedGuidance: 'All three apply: revoke `pods: create`/`pods/exec` from CI in prod, rotate exposed secrets & tokens, and enforce namespace separation + admission controls.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        escalation_verbs: 'pods and pods/exec',
        impersonated_sa: 'sa-payment-admin',
        stolen_secret_name: 'prod-db-master-secret',
        rbac_hardening: ['remove_pods_create_exec', 'rotate_db_and_sa', 'isolate_ns_and_admission'],
      },
      incidentSummary:
        'Even without `secrets` RBAC access, `sa-ci-staging` used `pods: create` to spin up `debug-helper-99` mounting `prod-db-master-secret` and `sa-payment-admin`, then ran `pods/exec` to dump both.',
      rootCause:
        'Granting `pods: create` (and `deployments`/`daemonsets: create`) plus `pods/exec` inside a sensitive namespace effectively grants read access to every Secret and ServiceAccount in that namespace.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'resources: ["pods", "pods/exec"] verbs: ["get", "list", "create"]', supportsConclusion: 'Indirect secret/SA privilege escalation path.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'debug-helper-99 -> serviceAccountName: sa-payment-admin, envFrom: prod-db-master-secret', supportsConclusion: 'Mounted target secret and privileged SA.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'pods/exec ... env; cat .../token', supportsConclusion: 'Extracted both credentials interactively.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `ci-pod-operator` (ev-1) noticing `pods` + `pods/exec` `create` in `prod-payments`.',
        'Trace `debug-helper-99` creation (ev-2) and `pods/exec` dump (ev-3).',
      ],
      containmentSteps: [
        'Delete `debug-helper-99`, revoke `sa-ci-staging` permissions in `prod-payments`, rotate `prod-db-master-secret`, and rotate `sa-payment-admin`.',
      ],
      remediationSteps: [
        'Remove `pods/exec` and unrestricted `pods/deployments: create` from CI; deploy via GitOps from reviewed repositories with strict namespace isolation and admission policies.',
      ],
      verificationSteps: [
        'Confirm `kubectl auth can-i create pods/exec -n prod-payments --as=system:serviceaccount:prod-payments:sa-ci-staging` returns `no`.',
      ],
      keyTakeaways: [
        'In Kubernetes RBAC, denying `secrets` means little if the principal can `create` pods (or workloads) + `exec`/view logs in the same namespace.',
        'Treat `pods/exec` and pod-creation verbs as high-privilege rights in production.',
      ],
      mitreTechniques: ['T1609 - Container Administration Command', 'T1552.007 - Container API'],
      references: [
        { title: 'Kubernetes Security - RBAC Privilege Escalation Paths', identifier: 'K8s RBAC Esc' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        escalation_verbs: 'pods, pods/exec',
        impersonated_sa: 'sa-payment-admin',
        stolen_secret_name: 'prod-db-master-secret',
        rbac_hardening: ['remove_pods_create_exec', 'rotate_db_and_sa', 'isolate_ns_and_admission'],
      },
    ],
  },
  {
    challengeId: 'k8s-08',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-08',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 8,
    title: 'Multi-Tenant Ingress Annotation Injection Exposing Controller Credentials',
    difficulty: 'Hard',
    severity: 'Critical',
    environment: 'Multi-Tenant Kubernetes Cluster (NGINX Ingress)',
    estimatedMinutes: 20,
    tags: ['kubernetes', 'ingress-controller', 'annotation-injection', 'multi-tenant'],
    learningObjectives: [
      'Understand NGINX Ingress `configuration-snippet` annotation injection risks in multi-tenant clusters',
      'Trace arbitrary nginx directive injection reaching the controller’s cluster-wide ServiceAccount token (`CVE-2021-25742` / snippet risk)',
      'Disable `allow-snippet-annotations`, restrict Ingress RBAC, and validate annotations via admission controllers',
    ],
    briefing:
      'A low-privilege tenant team in namespace `marketing` only holds RBAC permission to create `Ingress` objects in their own namespace—yet the shared cluster ingress controller unexpectedly served internal TLS keys and its own cluster-wide ServiceAccount token externally.',
    objective:
      'Examine the tenant `Ingress` YAML, the controller ConfigMap, and access/audit logs to identify the annotation injection exploit, compromised ServiceAccount, and hardened controller setting.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Tenant Ingress Manifest (namespace: marketing)',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'apiVersion: networking.k8s.io/v1',
          'kind: Ingress',
          'metadata:',
          '  name: promo-site',
          '  namespace: marketing',
          '  annotations:',
          '    nginx.ingress.kubernetes.io/configuration-snippet: |',
          '      location /debug-sa { alias /var/run/secrets/kubernetes.io/serviceaccount/token; }',
          'spec:',
          '  rules:',
          '  - host: promo.corp.example',
          '    http:',
          '      paths:',
          '      - path: /',
          '        pathType: Prefix',
          '        backend: { service: { name: static-web, port: { number: 80 } } }',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'ingress-nginx-controller ConfigMap (namespace: ingress-nginx)',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'kind: ConfigMap',
          'metadata:',
          '  name: ingress-nginx-controller',
          '  namespace: ingress-nginx',
          'data:',
          '  allow-snippet-annotations: "true"',
          '  annotations-risk-level: "Critical"',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'ingress-nginx Controller ClusterRole Permissions',
        category: 'Kubernetes Config',
        formatHint: 'text',
        sourceDevice: 'k8s-api-01',
        content: [
          'ClusterRole ingress-nginx grants `get, list, watch` on `secrets` across ALL namespaces in the cluster (needed to load TLS certs).',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'HTTP Access & API Audit Log (203.0.113.45)',
        category: 'Web/Cluster Logs',
        formatHint: 'text',
        sourceDevice: 'ingress-nginx',
        content: [
          '14:30:11Z 203.0.113.45 GET https://promo.corp.example/debug-sa -> 200 OK (bytes=1184)',
          '14:30:40Z k8s-api-01: system:serviceaccount:ingress-nginx:ingress-nginx list secrets (all namespaces) from sourceIP 203.0.113.45 -> 200 OK',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Admission Policy Inventory',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'kyverno-01',
        content: [
          'No Kyverno/OPA rule restricts `configuration-snippet` or `server-snippet` annotations on Ingress resources.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Multi-tenant Kubernetes cluster with tenant Ingress definitions processed by cluster-wide ingress controller.',
      nodes: [
        { id: 'ext', label: 'External Client', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '203.0.113.45' },
        { id: 'ing', label: 'ingress-nginx Controller', type: 'cloud', role: 'proxy', zone: 'dmz', ipOrCidr: '10.244.0.50' },
        { id: 'api', label: 'k8s-api-01', type: 'cloud', role: 'control-plane', zone: 'management', ipOrCidr: '10.240.0.10' },
      ],
      links: [
        { from: 'ext', to: 'ing', label: 'GET /debug-sa -> Controller SA Token' },
        { from: 'ext', to: 'api', label: 'Kubernetes API Requests' },
      ],
    },
    hints: [
      'Because `allow-snippet-annotations: "true"` is enabled (ev-2), any tenant who can create an `Ingress` object in `marketing` can inject raw NGINX config directives (`configuration-snippet` in ev-1) directly into the shared `ingress-nginx-controller` pod!',
      'Since `ingress-nginx` holds cluster-wide `secrets: list` permissions (ev-3) to serve TLS certificates, exposing its `/var/run/secrets/kubernetes.io/serviceaccount/token` via `alias` handed `203.0.113.45` every Secret in the cluster (ev-4)!',
      'Set `allow-snippet-annotations: "false"`, block snippet annotations via Kyverno/OPA + upgrade `ingress-nginx` (`strict-validate-path-type`), rotate `ingress-nginx` SA tokens + cluster TLS/app Secrets, and restrict K8s API access.',
    ],
    investigationFields: [
      {
        id: 'injected_annotation',
        label: 'Dangerous Ingress Annotation Allowing Raw NGINX Directives',
        prompt: 'Enter the annotation key used in `promo-site` (ev-1).',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Provide a concise technical finding grounded in the evidence',
      },
      {
        id: 'controller_cm_flag',
        label: 'Hardened ConfigMap Setting Disabling Snippet Injection on the Ingress Controller',
        prompt: 'Enter the hardened ConfigMap `key: value` setting required in ev-2 to disable snippet annotations.',
        type: 'config_command',
        weight: 25,
        required: true,
        placeholder: 'Enter exact directive, key: value pair, or configuration line',
      },
      {
        id: 'compromised_sa',
        label: 'Cluster-Wide ServiceAccount Token Exposed by the Snippet',
        prompt: 'Which ServiceAccount’s token was dumped and used at 14:30:40Z (ev-4)?',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'ingress_remediation',
        label: 'Required Containment & Multi-Tenant Ingress Controls',
        prompt: 'Select all required actions.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'disable_snippets', label: 'Disable snippet annotations in the controller ConfigMap, remove `promo-site` snippet, and block snippet annotations in admission (Kyverno/OPA)' },
          { id: 'rotate_all_secrets', label: 'Rotate the compromised controller SA token, cluster TLS private keys, and all Secrets accessible during the breach window' },
          { id: 'scope_ingress_ns_and_api', label: 'Use `--watch-namespace` / dedicated Ingress controllers per trust tier and block public internet access to K8s API `:6443`' },
          { id: 'lower_risk_level_label', label: 'Change `annotations-risk-level` from `Critical` to `Low` while leaving snippet annotations enabled' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'injected_annotation',
        canonicalAnswer: 'nginx.ingress.kubernetes.io/configuration-snippet',
        acceptedAlternatives: ['configuration-snippet'],
        missedGuidance: 'Check `metadata.annotations` in ev-1.',
      },
      {
        fieldId: 'controller_cm_flag',
        canonicalAnswer: 'allow-snippet-annotations: "false"',
        acceptedAlternatives: [
          'allow-snippet-annotations: false',
          'allow-snippet-annotations="false"',
          'allow-snippet-annotations=false',
        ],
        acceptedPatterns: ['allow-snippet-annotations\\s*[:=]\\s*["\']?false["\']?'],
        forbiddenPatterns: ['allow-snippet-annotations\\s*[:=]\\s*["\']?true["\']?'],
        missedGuidance: 'Set `allow-snippet-annotations` explicitly to `"false"` in the controller ConfigMap (ev-2).',
      },
      {
        fieldId: 'compromised_sa',
        canonicalAnswer: 'ingress-nginx',
        acceptedAlternatives: ['system:serviceaccount:ingress-nginx:ingress-nginx'],
        missedGuidance: 'Check the `system:serviceaccount:...` identity in ev-4.',
      },
      {
        fieldId: 'ingress_remediation',
        canonicalAnswer: ['disable_snippets', 'rotate_all_secrets', 'scope_ingress_ns_and_api'],
        missedGuidance: 'Disable snippet annotations (+ admission block), rotate controller SA token + cluster secrets, and isolate multi-tenant ingress/API exposure.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        injected_annotation: 'nginx.ingress.kubernetes.io/configuration-snippet',
        controller_cm_flag: 'allow-snippet-annotations: "false"',
        compromised_sa: 'ingress-nginx',
        ingress_remediation: ['disable_snippets', 'rotate_all_secrets', 'scope_ingress_ns_and_api'],
      },
      incidentSummary:
        'Because `allow-snippet-annotations: "true"` was enabled, namespace `marketing`’s `promo-site` Ingress injected `configuration-snippet` (`alias /var/run/secrets/kubernetes.io/serviceaccount/token`), exposing `ingress-nginx`’s cluster-wide Secret-reading token to `203.0.113.45`.',
      rootCause:
        'Enabling arbitrary NGINX snippet annotations in a multi-tenant Ingress controller without disabling `allow-snippet-annotations` or enforcing annotation admission policies.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'nginx.ingress.kubernetes.io/configuration-snippet: alias .../serviceaccount/token', supportsConclusion: 'Injects direct file read directive into NGINX.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'allow-snippet-annotations: "true"', supportsConclusion: 'Permitted the dangerous snippet globally.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: '203.0.113.45 GET /debug-sa -> 200 / list secrets all namespaces', supportsConclusion: 'Confirmed cluster-wide secret exfiltration.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `promo-site` Ingress YAML spotting `configuration-snippet` serving `/var/run/secrets/kubernetes.io/serviceaccount/token`.',
        'Verify `allow-snippet-annotations: "true"` in `ingress-nginx-controller` ConfigMap (ev-2) and `203.0.113.45` dumping Secrets (ev-4).',
      ],
      containmentSteps: [
        'Delete `promo-site`, set `allow-snippet-annotations: "false"`, restart `ingress-nginx`, and rotate `ingress-nginx` tokens + all cluster Secrets/TLS keys.',
      ],
      remediationSteps: [
        'Ban `configuration-snippet`/`server-snippet` annotations at admission (Kyverno/OPA), migrate to Gateway API (`HTTPRoute`), and isolate untrusted tenants onto separate Ingress controllers.',
      ],
      verificationSteps: [
        'Verify applying an Ingress with `configuration-snippet` fails admission/validation and `/debug-sa` returns 404.',
      ],
      keyTakeaways: [
        'In multi-tenant clusters, `allow-snippet-annotations: "true"` turns namespace-level `Ingress` write access into cluster-wide secret compromise.',
        'Upgrade ingress-nginx and prefer Kubernetes Gateway API over raw NGINX config snippets.',
      ],
      mitreTechniques: ['T1190 - Exploit Public-Facing Application', 'T1552.007 - Container API'],
      references: [
        { title: 'Kubernetes Ingress-NGINX CVE-2021-25742 / Annotation Security', identifier: 'Ingress-NGINX Security' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        injected_annotation: 'configuration-snippet',
        controller_cm_flag: 'allow-snippet-annotations: false',
        compromised_sa: 'system:serviceaccount:ingress-nginx:ingress-nginx',
        ingress_remediation: ['disable_snippets', 'rotate_all_secrets', 'scope_ingress_ns_and_api'],
      },
    ],
  },
  {
    challengeId: 'k8s-09',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-09',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 9,
    title: 'Fail-Open Admission Webhook Allowing Unsigned Crypto-Miner Image Deployment',
    difficulty: 'Hard',
    severity: 'High',
    environment: 'Kubernetes Admission Control & Image Provenance (Kyverno/Sigstore)',
    estimatedMinutes: 20,
    tags: ['kubernetes', 'admission-webhook', 'cosign', 'fail-open', 'supply-chain'],
    learningObjectives: [
      'Recognize fail-open admission vulnerabilities caused by permissive failure policies and tight webhook timeouts',
      'Correlate API Server admission latency/timeout logs with unauthorized container image admissions',
      'Configure `failurePolicy: Fail` safely (with `namespaceSelector` excluding `kube-system` and HA webhook replicas)',
    ],
    briefing:
      'Production cluster `k8s-prod-01` enforces Cosign cryptographic image signing via Kyverno `ValidatingWebhookConfiguration`. Yet during a control-plane autoscaling spike at 08:15Z, an unapproved unsigned image (`public.registry.example/xmr-worker:1.0`) was scheduled and executed inside namespace `apps`.',
    objective:
      'Analyze the `ValidatingWebhookConfiguration`, Kyverno policy, and API Server audit logs to discover why the unsigned image passed admission and harden fail-closed controls safely.',
    evidence: [
      {
        id: 'ev-1',
        label: 'ValidatingWebhookConfiguration: kyverno-verify-images',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'apiVersion: admissionregistration.k8s.io/v1',
          'kind: ValidatingWebhookConfiguration',
          'metadata:',
          '  name: kyverno-verify-images',
          'webhooks:',
          '- name: validate.kyverno.svc',
          '  failurePolicy: Ignore',
          '  timeoutSeconds: 1',
          '  namespaceSelector:',
          '    matchExpressions:',
          '    - key: kubernetes.io/metadata.name',
          '      operator: NotIn',
          '      values: ["kube-system"]',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Kubernetes API Server & Webhook Audit Log (08:15:12Z)',
        category: 'Cluster Logs',
        formatHint: 'json',
        sourceDevice: 'k8s-api-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T08:15:12Z',
            verb: 'create',
            objectRef: { resource: 'pods', namespace: 'apps', name: 'batch-worker-91' },
            image: 'public.registry.example/xmr-worker:1.0',
            annotations: {
              'failed-admission-webhooks': 'validate.kyverno.svc (context deadline exceeded after 1s)',
              'kyverno-replicas': '1 (restarting during node drain)',
            },
            responseStatus: { code: 201 },
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'Kyverno VerifyImages ClusterPolicy',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'kyverno-01',
        content: [
          'spec:',
          '  validationFailureAction: Audit  # Also left in Audit mode instead of Enforce!',
          '  rules:',
          '  - name: check-corp-cosign',
          '    verifyImages:',
          '    - imageReferences: ["registry.corp.internal/*"]',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Image Pattern Gap Observation',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Notice check-corp-cosign only matched `registry.corp.internal/*` — any external registry (`public.registry.example/*`) wasn’t even blocked by the image list!',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Runtime Alert on apps/batch-worker-91',
        category: 'EDR Telemetry',
        formatHint: 'text',
        sourceDevice: 'falco-01',
        content: [
          'Falco Alert: Stratum cryptomining connection from batch-worker-91 -> 198.51.100.240:3333.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Kubernetes API server invoking admission policy webhook during workload creation against container registries.',
      nodes: [
        { id: 'api', label: 'k8s-api-01', type: 'cloud', role: 'control-plane', zone: 'management', ipOrCidr: '10.240.0.10' },
        { id: 'kyv', label: 'Kyverno (1 Replica)', type: 'server', role: 'service', zone: 'management', ipOrCidr: '10.244.0.25' },
        { id: 'pod', label: 'apps/batch-worker-91', type: 'endpoint', role: 'pod', zone: 'internal', ipOrCidr: '10.244.5.44' },
      ],
      links: [
        { from: 'api', to: 'kyv', label: 'Admission Webhook Call' },
        { from: 'api', to: 'pod', label: 'Admitted 201 public.registry.example/xmr-worker:1.0' },
      ],
    },
    hints: [
      'Three separate admission gaps allowed `public.registry.example/xmr-worker:1.0` into `apps`: first inspect the webhook failure policy and `timeoutSeconds: 1` in ev-1/ev-2 when single-replica Kyverno timed out.',
      '(2) `validationFailureAction: Audit` only logged warnings instead of blocking (`Enforce`). (3) `imageReferences: ["registry.corp.internal/*"]` didn’t block untrusted public registries (`*`)!',
      'Set `failurePolicy: Fail` (keeping `kube-system` + webhook namespace excluded to prevent cluster deadlock, plus >=3 HA replicas & 10s timeout), switch policy to `Enforce`, and verify `"*"` against `registry.corp.internal/*` signed digests.',
    ],
    investigationFields: [
      {
        id: 'webhook_fail_open_field',
        label: 'Webhook Setting Causing Fail-Open Bypass on Timeout',
        prompt: 'Provide the `ValidatingWebhookConfiguration` line (`key: value`) that allowed Pods through when Kyverno timed out.',
        type: 'config_command',
        weight: 25,
        required: true,
        placeholder: 'Enter exact directive, key: value pair, or configuration line',
      },
      {
        id: 'kyverno_action_bug',
        label: 'Policy Field Preventing Hard Rejection Even When Webhook Succeeds',
        prompt: 'Enter the `validationFailureAction` line in ev-3 that logs instead of blocking.',
        type: 'config_command',
        weight: 25,
        required: true,
        placeholder: 'Enter exact directive, key: value pair, or configuration line',
      },
      {
        id: 'image_scope_flaw',
        label: 'Why `public.registry.example/*` Escaped the VerifyImages Rule',
        prompt: 'Explain the flaw in `imageReferences: ["registry.corp.internal/*"]` (ev-3/ev-4).',
        type: 'single_select',
        weight: 20,
        required: true,
        options: [
          { id: 'only_matched_internal_reg', label: 'The rule only matched `registry.corp.internal/*` without a companion policy denying external/unapproved registries (`*`)' },
          { id: 'cosign_allows_xmr', label: 'Cosign automatically trusts `:1.0` tags' },
          { id: 'falco_disabled_webhook', label: 'Falco overrode the Kyverno webhook' },
        ],
      },
      {
        id: 'admission_fixes',
        label: 'Required Admission, Provenance & Resilience Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'fail_closed_ha', label: 'Set `failurePolicy: Fail`, run HA webhook replicas (`>= 3`), raise timeout (e.g., 10s), and keep `kube-system`/webhook namespaces safely excluded' },
          { id: 'enforce_all_registries', label: 'Set `validationFailureAction: Enforce`, deny unapproved external registries (`*`), and require Cosign signatures + `@sha256:` digests for `registry.corp.internal/*`' },
          { id: 'cleanup_miner_workload', label: 'Delete `batch-worker-91`, block `198.51.100.240:3333`, and audit how the Pod spec was submitted' },
          { id: 'set_timeout_0', label: 'Lower `timeoutSeconds` to `0` while keeping the fail-open webhook policy' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'webhook_fail_open_field',
        canonicalAnswer: 'failurePolicy: Ignore',
        acceptedPatterns: ['failurePolicy\\s*:\\s*Ignore'],
        missedGuidance: 'Check `webhooks[0].failurePolicy` in ev-1.',
      },
      {
        fieldId: 'kyverno_action_bug',
        canonicalAnswer: 'validationFailureAction: Audit',
        acceptedPatterns: ['validationFailureAction\\s*:\\s*Audit'],
        missedGuidance: 'Check `spec.validationFailureAction` in ev-3.',
      },
      {
        fieldId: 'image_scope_flaw',
        canonicalAnswer: 'only_matched_internal_reg',
        missedGuidance: 'Matching only `registry.corp.internal/*` ignores any external registry unless another `Enforce` rule blocks non-approved registries.',
      },
      {
        fieldId: 'admission_fixes',
        canonicalAnswer: ['fail_closed_ha', 'enforce_all_registries', 'cleanup_miner_workload'],
        missedGuidance: 'Enable `failurePolicy: Fail` safely (HA + system exclusions), enforce `validationFailureAction: Enforce` across all registries (`*`) with Cosign, and clean up the miner pod.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        webhook_fail_open_field: 'failurePolicy: Ignore',
        kyverno_action_bug: 'validationFailureAction: Audit',
        image_scope_flaw: 'only_matched_internal_reg',
        admission_fixes: ['fail_closed_ha', 'enforce_all_registries', 'cleanup_miner_workload'],
      },
      incidentSummary:
        '`apps/batch-worker-91` deployed unsigned cryptominer `public.registry.example/xmr-worker:1.0` due to three admission gaps: (1) `failurePolicy: Ignore` + 1s timeout failed open on single-replica Kyverno latency, (2) `validationFailureAction: Audit` didn’t enforce, and (3) `imageReferences` checked only `registry.corp.internal/*`.',
      rootCause:
        'Fail-open webhook configuration (`failurePolicy: Ignore`) combined with non-enforcing `Audit` mode and missing external-registry allowlist enforcement.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'failurePolicy: Ignore / timeoutSeconds: 1', supportsConclusion: 'Admitted Pod on webhook timeout.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'context deadline exceeded after 1s -> 201 Created', supportsConclusion: 'Proves live fail-open bypass.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'validationFailureAction: Audit / imageReferences: ["registry.corp.internal/*"]', supportsConclusion: 'Reveals non-blocking mode and external-registry blind spot.' },
      ],
      stepByStepWalkthrough: [
        'Trace `201 Created` despite `failed-admission-webhooks` timeout in ev-2 back to `failurePolicy: Ignore` (ev-1).',
        'Spot secondary policy flaws in ev-3 (`Audit` mode + missing public registry block).',
      ],
      containmentSteps: [
        'Delete `batch-worker-91`, block `198.51.100.240:3333`, and rotate/audit permissions of whoever created the pod.',
      ],
      remediationSteps: [
        'Switch critical security webhooks to `failurePolicy: Fail` backed by >=3 HA replicas + `kube-system`/kyverno exclusions, set `validationFailureAction: Enforce`, and enforce both registry allow-listing and Cosign verification.',
      ],
      verificationSteps: [
        'Confirm deploying an unsigned or external-registry pod returns immediate `403 Forbidden` admission denial.',
      ],
      keyTakeaways: [
        'A single-replica admission webhook with `failurePolicy: Ignore` and a 1s timeout can be bypassed trivially under load.',
        'Exclude `kube-system` and the webhook namespace itself before enabling `failurePolicy: Fail` so control-plane self-healing never deadlocks.',
      ],
      mitreTechniques: ['T1525 - Implant Internal Image', 'T1496 - Resource Hijacking'],
      references: [
        { title: 'Kubernetes Dynamic Admission Control Best Practices', identifier: 'K8s Admission' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        webhook_fail_open_field: 'failurePolicy: Ignore',
        kyverno_action_bug: 'validationFailureAction: Audit',
        image_scope_flaw: 'only_matched_internal_reg',
        admission_fixes: ['fail_closed_ha', 'enforce_all_registries', 'cleanup_miner_workload'],
      },
    ],
  },
  {
    challengeId: 'k8s-10',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-K8S-10',
    topicSlug: 'kubernetes-container-security',
    orderInTopic: 10,
    title: 'End-to-End Kubernetes Cluster Breakout: Ingress Pivot, RBAC Pods/Exec, HostPath & Kubelet',
    difficulty: 'Expert',
    severity: 'Critical',
    environment: 'Production Multi-Namespace Kubernetes Cluster',
    estimatedMinutes: 30,
    tags: ['kubernetes', 'rbac', 'networkpolicy', 'hostpath', 'kubelet', 'incident-response'],
    learningObjectives: [
      'Correlate a four-stage Kubernetes cluster breach across Ingress/NetworkPolicy, RBAC, Pod Security, and Kubelet controls',
      'Trace lateral pivot from a DMZ microservice to privileged node escape and cluster-wide Secret exfiltration',
      'Architect defense-in-depth across NetworkPolicy, RBAC, Pod Security Admission, and Kubelet hardening',
    ],
    briefing:
      'SOC alerts reported external exfiltration of every database secret across production namespaces. Forensic capture reconstructed a multi-stage Kubernetes intrusion originating from `web-portal` (`namespace: dmz`) and escalating all the way to underlying worker node `node-wk-07` (`10.240.3.17`). Analyze all six artifacts to trace every flaw and fix the cluster.',
    objective:
      'Identify the initial internal target reached due to missing `NetworkPolicy`, the abused RBAC escalation vector, the host breakout mount path, the exposed kubelet port, and all required cluster remediations.',
    evidence: [
      {
        id: 'ev-1',
        label: 'CNI Flow Telemetry & NetworkPolicy Audit',
        category: 'Network Telemetry',
        formatHint: 'text',
        sourceDevice: 'cni-flow',
        content: [
          'NetworkPolicies in `dmz` and `ci-ops`: NONE',
          '19:01:02Z RCE inside dmz/web-portal (10.244.1.8) -> connected directly to ci-ops/runner-api (10.244.7.12:8081) -> dumped automounted sa-ci-ops token!',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'RBAC Role Bound to sa-ci-ops (namespace: ci-ops)',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'kind: Role',
          'metadata: { name: ci-ops-runner, namespace: ci-ops }',
          'rules:',
          '- apiGroups: [""]',
          '  resources: ["pods", "pods/exec"]',
          '  verbs: ["create", "get", "list"]',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Pod Manifest Spawned by sa-ci-ops',
        category: 'Kubernetes Config',
        formatHint: 'yaml',
        sourceDevice: 'k8s-api-01',
        content: [
          'kind: Pod',
          'metadata: { name: node-maint-99, namespace: ci-ops }',
          'spec:',
          '  nodeName: node-wk-07',
          '  hostPID: true',
          '  containers:',
          '  - name: maint',
          '    image: public.registry.example/busybox:latest',
          '    securityContext: { privileged: true }',
          '    volumeMounts: [{ name: cri-sock, mountPath: /host-var }]',
          '  volumes: [{ name: cri-sock, hostPath: { path: /var/lib/kubelet } }]',
          '# Namespace ci-ops lacked Pod Security Admission enforce=restricted & Kyverno image policy was in Audit mode!',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'node-wk-07 Node Audit & Kubelet Config (10.240.3.17)',
        category: 'Host Telemetry',
        formatHint: 'text',
        sourceDevice: 'node-wk-07',
        content: [
          'node-maint-99 read /host-var/pki/kubelet-client-current.pem and queried local kubelet tcp/10250 (anonymous.enabled=true, mode=AlwaysAllow)!',
          'Extracted node credentials & executed /run/ across pods on node-wk-07.',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Kubernetes API Server Audit Log (19:04:10Z)',
        category: 'Cluster Logs',
        formatHint: 'json',
        sourceDevice: 'k8s-api-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T19:04:10Z',
            actor: 'system:node:node-wk-07 (using stolen kubelet-client-current.pem)',
            verb: 'get',
            objectRef: { resource: 'secrets', namespace: 'prod-core', name: 'all-db-creds' },
            note: 'Also pivoted over tcp/10250 to other nodes on flat VPC network.',
          },
          null,
          2
        ),
      },
      {
        id: 'ev-6',
        label: 'Perimeter Egress Alert',
        category: 'Firewall Logs',
        formatHint: 'text',
        sourceDevice: 'fw-edge-01',
        content: [
          '19:05:12Z 10.240.3.17 -> 203.0.113.245:443 HTTPS POST /exfil 48 MB',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Multi-namespace Kubernetes cluster spanning DMZ frontend, CI operations namespace, worker node runtime, and external egress.',
      nodes: [
        { id: 'web', label: 'dmz/web-portal', type: 'endpoint', role: 'pod', zone: 'dmz', ipOrCidr: '10.244.1.8' },
        { id: 'runner', label: 'ci-ops/runner-api', type: 'cloud', role: 'pod', zone: 'internal', ipOrCidr: '10.244.7.12' },
        { id: 'node', label: 'node-wk-07 (Kubelet)', type: 'endpoint', role: 'host', zone: 'internal', ipOrCidr: '10.240.3.17' },
        { id: 'ext', label: 'External Endpoint', type: 'firewall', role: 'external', zone: 'external', ipOrCidr: '203.0.113.245' },
      ],
      links: [
        { from: 'web', to: 'runner', label: 'No NetworkPolicy -> :8081' },
        { from: 'runner', to: 'node', label: 'sa-ci-ops -> privileged hostPath /var/lib/kubelet' },
        { from: 'node', to: 'ext', label: 'TCP/443 Outbound Egress' },
      ],
    },
    hints: [
      'Stage 1 (Missing NetworkPolicy): `dmz/web-portal` connected straight to `ci-ops/runner-api` (`10.244.7.12:8081`) because neither namespace had `NetworkPolicy` isolation, stealing `sa-ci-ops`.',
      'Stage 2 & 3 (RBAC + Missing PSS/Admission): `sa-ci-ops` used `pods: create` to schedule `node-maint-99` (from untrusted `public.registry.example`!) with `privileged: true` and `hostPath: /var/lib/kubelet` onto `node-wk-07`.',
      'Stage 4 (Node & Kubelet): Escaping via `/var/lib/kubelet` yielded `kubelet-client-current.pem` + exposed `tcp/10250` (`AlwaysAllow`) to exfiltrate secrets to `203.0.113.245`.',
    ],
    investigationFields: [
      {
        id: 'lateral_target_pod_ip',
        label: 'Internal Service Pod IP Compromised via Missing NetworkPolicy',
        prompt: 'Enter the `ci-ops/runner-api` pod IPv4 reached from `dmz/web-portal`.',
        type: 'ip_cidr',
        weight: 20,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'hostpath_mounted',
        label: 'Sensitive Host Node Directory Mounted Into node-maint-99',
        prompt: 'Enter the `hostPath.path` value from ev-3 exposing kubelet PKI.',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'e.g., /path/to/affected/resource',
      },
      {
        id: 'exfil_dest_ip',
        label: 'External Exfiltration IPv4 Logged at Perimeter Firewall',
        prompt: 'Enter the destination IPv4 receiving 48 MB in ev-6.',
        type: 'ip_cidr',
        weight: 20,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'cluster_remediation',
        label: 'Complete Defense-in-Depth Kubernetes Remediation Controls',
        prompt: 'Select all required controls across Containment, NetworkPolicy, RBAC/PSS, Admission, and Kubelet.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'rebuild_node_rotate_all', label: 'Isolate & replace `node-wk-07` (`10.240.3.17`), rotate node/kubelet PKI certs, `sa-ci-ops`, and all `prod-core` DB credentials' },
          { id: 'enforce_netpol_segmentation', label: 'Implement default-deny `NetworkPolicy` in `dmz`, `ci-ops`, and `prod-core` (blocking `dmz -> ci-ops` and unnecessary egress)' },
          { id: 'enforce_pss_and_admission', label: 'Enforce Pod Security `restricted` (`no privileged/hostPath/hostPID`), set image-signing admission to `Enforce` + `failurePolicy: Fail`, and remove `pods/create` + `pods/exec` from runtime pods' },
          { id: 'harden_kubelet_and_10250', label: 'Disable kubelet `anonymous.enabled`, enforce `authorization.mode: Webhook` + client CA, and firewall `tcp/10250` strictly to control-plane API servers' },
          { id: 'allow_dmz_to_ciops', label: 'Keep `dmz -> ci-ops` open and only rename `node-maint-99`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'lateral_target_pod_ip',
        canonicalAnswer: '10.244.7.12',
        acceptedAlternatives: ['10.244.7.12/32'],
        missedGuidance: 'Review ev-1 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 'hostpath_mounted',
        canonicalAnswer: '/var/lib/kubelet',
        acceptedAlternatives: ['hostPath: /var/lib/kubelet'],
        acceptedPatterns: ['/var/lib/kubelet'],
        missedGuidance: 'Check `volumes[].hostPath.path` in `ev-3`.',
      },
      {
        fieldId: 'exfil_dest_ip',
        canonicalAnswer: '203.0.113.245',
        acceptedAlternatives: ['203.0.113.245/32'],
        missedGuidance: 'Review ev-6 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 'cluster_remediation',
        canonicalAnswer: [
          'rebuild_node_rotate_all',
          'enforce_netpol_segmentation',
          'enforce_pss_and_admission',
          'harden_kubelet_and_10250',
        ],
        missedGuidance: 'All four layers apply: node replacement + secret/PKI rotation, NetworkPolicy microsegmentation, PSS `restricted` + `Enforce`/`Fail` admission + tight RBAC, and kubelet `Webhook`/10250 hardening.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        lateral_target_pod_ip: '10.244.7.12',
        hostpath_mounted: '/var/lib/kubelet',
        exfil_dest_ip: '203.0.113.245',
        cluster_remediation: [
          'rebuild_node_rotate_all',
          'enforce_netpol_segmentation',
          'enforce_pss_and_admission',
          'harden_kubelet_and_10250',
        ],
      },
      incidentSummary:
        'RCE on `dmz/web-portal` exploited missing `NetworkPolicy` to hit `ci-ops/runner-api` (`10.244.7.12:8081`), stole `sa-ci-ops`, abused `pods: create` + absent PSS/Enforce admission to launch `privileged` pod `node-maint-99` mounting `/var/lib/kubelet` on `node-wk-07`, and leveraged node certs + exposed `tcp/10250` (`AlwaysAllow`) to exfiltrate `prod-core` secrets to `203.0.113.245`.',
      rootCause:
        'Simultaneous breakdown across four Kubernetes control layers: flat pod networking, broad `pods: create` RBAC, unenforced Pod Security & image admission, and insecure `AlwaysAllow` kubelet.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'NetworkPolicies NONE / web-portal -> runner-api (10.244.7.12:8081)', supportsConclusion: 'Initial cross-namespace lateral hop.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'ci-ops-runner pods/pods/exec create', supportsConclusion: 'Allowed launching arbitrary breakout pod.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'privileged: true / hostPath: /var/lib/kubelet', supportsConclusion: 'Escaped to node-wk-07 kubelet PKI.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: 'kubelet-client-current.pem & tcp/10250 AlwaysAllow', supportsConclusion: 'Cluster secret access & lateral node compromise.' },
      ],
      stepByStepWalkthrough: [
        'Trace lateral pivot from `10.244.1.8` (`dmz`) to `10.244.7.12:8081` (`ci-ops`) due to zero `NetworkPolicy` (ev-1).',
        'Trace `sa-ci-ops` launching `node-maint-99` (`privileged: true`, `hostPath: /var/lib/kubelet`) onto `node-wk-07` (ev-2/3).',
        'Trace theft of `kubelet-client-current.pem` and exfiltration to `203.0.113.245:443` (ev-4/5/6).',
      ],
      containmentSteps: [
        'Block `203.0.113.245`, drain & terminate `node-wk-07`, delete `node-maint-99`, and rotate all node certs, `sa-ci-ops`, and `prod-core` secrets.',
      ],
      remediationSteps: [
        'Deploy default-deny `NetworkPolicy` across all namespaces, enforce Pod Security `restricted` + `Enforce`/`Fail` image-signing admission, remove `pods: create`/`pods/exec` from runtime pods, and harden kubelet (`Webhook` authz + firewall `10250`).',
      ],
      verificationSteps: [
        'Test `dmz -> ci-ops` traffic drops, verify `privileged`/`hostPath` pods fail admission, and verify `:10250` rejects unauthenticated requests.',
      ],
      keyTakeaways: [
        'Kubernetes defense-in-depth requires hardening NetworkPolicy, RBAC, Pod Security Standards, Admission Control, and Kubelet together.',
        'Any pod mounting `/var/lib/kubelet` or `hostPath` compromises node identity credentials.',
      ],
      mitreTechniques: ['T1611 - Escape to Host', 'T1552.007 - Container API', 'T1021 - Remote Services', 'T1041 - Exfiltration Over C2 Channel'],
      references: [
        { title: 'NSA & CISA Kubernetes Hardening Guide', identifier: 'NSA-CISA K8s' },
        { title: 'CIS Kubernetes Benchmark', identifier: 'CIS K8s' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        lateral_target_pod_ip: '10.244.7.12/32',
        hostpath_mounted: '/var/lib/kubelet',
        exfil_dest_ip: '203.0.113.245/32',
        cluster_remediation: [
          'rebuild_node_rotate_all',
          'enforce_netpol_segmentation',
          'enforce_pss_and_admission',
          'harden_kubelet_and_10250',
        ],
      },
    ],
  },
];
