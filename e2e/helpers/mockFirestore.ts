import type { Page, Route } from '@playwright/test';

export interface MockFirestoreDocument {
  name: string;
  fields: Record<string, unknown>;
  createTime: string;
  updateTime: string;
}

export interface MockFirestoreOptions {
  /**
   * When >= 400 (e.g. 403), every Firestore REST and WebChannel call fails with that HTTP error
   * and `PERMISSION_DENIED` to simulate intentional permission-denied scenarios.
   * When omitted or 200, runs a deterministic stateful in-memory Firestore protocol mock.
   */
  status?: number;
  /**
   * Optional pre-seeded documents keyed by full Firestore document resource name
   * (`projects/<project>/databases/<db>/documents/<path>`).
   */
  initialDocs?: Record<string, Record<string, unknown>>;
}

export interface MockFirestoreController {
  getDocument: (docNameOrSuffix: string) => MockFirestoreDocument | undefined;
  listDocumentNames: () => string[];
  getRequestCount: () => number;
  getDeniedCount: () => number;
  setStatus: (status: number) => void;
  clear: () => void;
}

interface WebChannelSession {
  sid: string;
  gsessionid: string;
  kind: 'Listen' | 'Write';
  nextAid: number;
  lastSentAid: number;
  queue: Array<[number, unknown]>;
  processedRids: Set<string>;
  waiter: (() => void) | null;
  closed: boolean;
}

interface FirestoreFieldTransform {
  fieldPath?: string;
  setToServerValue?: string;
  appendMissingElements?: { values?: unknown[] };
  removeAllFromArray?: { values?: unknown[] };
  increment?: { integerValue?: string; doubleValue?: number };
}

interface FirestoreWritePayload {
  update?: {
    name?: string;
    fields?: Record<string, unknown>;
  };
  updateMask?: {
    fieldPaths?: string[];
  };
  updateTransforms?: FirestoreFieldTransform[];
  transform?: {
    document?: string;
    fieldTransforms?: FirestoreFieldTransform[];
  };
  delete?: string;
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function encodeWebChannelRaw(jsonText: string): string {
  const payload = `${jsonText}\n`;
  return `${payload.length}\n${payload}`;
}

function encodeWebChannelFrame(messages: Array<[number, unknown]>): string {
  return encodeWebChannelRaw(JSON.stringify(messages));
}

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function getNestedField(fields: Record<string, unknown>, fieldPath: string): unknown {
  const segments = fieldPath.split('.').filter(Boolean);
  let cursor: unknown = fields;
  for (let i = 0; i < segments.length; i += 1) {
    if (!cursor || typeof cursor !== 'object') return undefined;
    const rec = cursor as Record<string, unknown>;
    const segment = segments[i];
    if (i === 0) {
      cursor = rec[segment];
    } else {
      const mapVal = rec.mapValue as { fields?: Record<string, unknown> } | undefined;
      cursor = mapVal?.fields?.[segment];
    }
  }
  return cursor;
}

function setNestedField(fields: Record<string, unknown>, fieldPath: string, value: unknown): void {
  const segments = fieldPath.split('.').filter(Boolean);
  if (segments.length === 0) return;
  if (segments.length === 1) {
    if (value === undefined) {
      delete fields[segments[0]];
    } else {
      fields[segments[0]] = value;
    }
    return;
  }

  let currentMap = fields;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    const existing = currentMap[seg] as { mapValue?: { fields?: Record<string, unknown> } } | undefined;
    if (!existing || typeof existing !== 'object' || !existing.mapValue || typeof existing.mapValue !== 'object') {
      currentMap[seg] = { mapValue: { fields: {} } };
    } else if (!existing.mapValue.fields || typeof existing.mapValue.fields !== 'object') {
      existing.mapValue.fields = {};
    }
    currentMap = (currentMap[seg] as { mapValue: { fields: Record<string, unknown> } }).mapValue.fields;
  }
  const leaf = segments[segments.length - 1];
  if (value === undefined) {
    delete currentMap[leaf];
  } else {
    currentMap[leaf] = value;
  }
}

function applyFieldTransforms(
  fields: Record<string, unknown>,
  transforms: FirestoreFieldTransform[] | undefined,
  nowIso: string
): unknown[] {
  if (!Array.isArray(transforms) || transforms.length === 0) return [];
  const results: unknown[] = [];
  for (const tf of transforms) {
    const fieldPath = tf.fieldPath;
    if (!fieldPath) {
      results.push({ nullValue: null });
      continue;
    }

    if (tf.setToServerValue === 'REQUEST_TIME') {
      const ts = { timestampValue: nowIso };
      setNestedField(fields, fieldPath, ts);
      results.push(ts);
      continue;
    }

    if (tf.appendMissingElements?.values) {
      const existing = getNestedField(fields, fieldPath) as
        | { arrayValue?: { values?: unknown[] } }
        | undefined;
      const list = Array.isArray(existing?.arrayValue?.values)
        ? deepClone(existing.arrayValue.values)
        : [];
      for (const candidate of tf.appendMissingElements.values) {
        const serialized = JSON.stringify(candidate);
        if (!list.some((item) => JSON.stringify(item) === serialized)) {
          list.push(deepClone(candidate));
        }
      }
      setNestedField(fields, fieldPath, { arrayValue: { values: list } });
      results.push({ nullValue: null });
      continue;
    }

    if (tf.removeAllFromArray?.values) {
      const existing = getNestedField(fields, fieldPath) as
        | { arrayValue?: { values?: unknown[] } }
        | undefined;
      const list = Array.isArray(existing?.arrayValue?.values)
        ? deepClone(existing.arrayValue.values)
        : [];
      const toRemove = new Set(tf.removeAllFromArray.values.map((v) => JSON.stringify(v)));
      const filtered = list.filter((item) => !toRemove.has(JSON.stringify(item)));
      setNestedField(fields, fieldPath, { arrayValue: { values: filtered } });
      results.push({ nullValue: null });
      continue;
    }

    if (tf.increment) {
      const existing = getNestedField(fields, fieldPath) as
        | { integerValue?: string; doubleValue?: number }
        | undefined;
      const baseNum =
        existing?.integerValue !== undefined
          ? Number(existing.integerValue)
          : typeof existing?.doubleValue === 'number'
            ? existing.doubleValue
            : 0;
      const delta =
        tf.increment.integerValue !== undefined
          ? Number(tf.increment.integerValue)
          : typeof tf.increment.doubleValue === 'number'
            ? tf.increment.doubleValue
            : 0;
      const nextNum = baseNum + delta;
      const nextVal = Number.isInteger(nextNum)
        ? { integerValue: String(nextNum) }
        : { doubleValue: nextNum };
      setNestedField(fields, fieldPath, nextVal);
      results.push(nextVal);
      continue;
    }

    results.push({ nullValue: null });
  }
  return results;
}

/**
 * Installs a deterministic, isolated in-memory Firestore protocol mock on `page`
 * covering both REST RPCs (`batchGet`, `commit`, `beginTransaction`, `runQuery`,
 * `runAggregationQuery`) and Google WebChannel long-polling streams (`Listen/channel`,
 * `Write/channel`) used by `@firebase/firestore`.
 *
 * Guarantees zero requests leak to production Firestore while allowing explicit
 * permission-denied simulation (`status: 403`) whenever a test opts into it.
 */
export async function installMockFirestore(
  page: Page,
  options?: MockFirestoreOptions
): Promise<MockFirestoreController> {
  let activeStatus = options?.status ?? 200;
  let requestCount = 0;
  let deniedCount = 0;
  let sessionSeq = 0;
  let tokenSeq = 0;
  let txSeq = 0;
  let pageClosed = false;

  const docs = new Map<string, MockFirestoreDocument>();
  if (options?.initialDocs) {
    const seedNow = new Date().toISOString();
    for (const [name, fields] of Object.entries(options.initialDocs)) {
      docs.set(name, {
        name,
        fields: deepClone(fields),
        createTime: seedNow,
        updateTime: seedNow,
      });
    }
  }

  const sessions = new Map<string, WebChannelSession>();

  const wakeSession = (session: WebChannelSession) => {
    const waiter = session.waiter;
    if (waiter) {
      session.waiter = null;
      waiter();
    }
  };

  const enqueueSessionData = (session: WebChannelSession, responseObj: Record<string, unknown>) => {
    session.queue.push([session.nextAid++, [responseObj]]);
    wakeSession(session);
  };

  page.on('close', () => {
    pageClosed = true;
    for (const session of sessions.values()) {
      session.closed = true;
      wakeSession(session);
    }
    sessions.clear();
  });

  const applyWrite = (
    write: FirestoreWritePayload,
    nowIso: string
  ): { updateTime: string; transformResults?: unknown[] } => {
    if (typeof write.delete === 'string' && write.delete) {
      docs.delete(write.delete);
      return { updateTime: nowIso };
    }

    if (write.update?.name) {
      const name = write.update.name;
      const existing = docs.get(name);
      let nextFields: Record<string, unknown>;
      const incomingFields = write.update.fields ?? {};

      if (write.updateMask && Array.isArray(write.updateMask.fieldPaths)) {
        nextFields = existing ? deepClone(existing.fields) : {};
        for (const fieldPath of write.updateMask.fieldPaths) {
          const val = getNestedField(incomingFields, fieldPath);
          setNestedField(nextFields, fieldPath, val === undefined ? undefined : deepClone(val));
        }
      } else {
        nextFields = deepClone(incomingFields);
      }

      const transformResults = applyFieldTransforms(nextFields, write.updateTransforms, nowIso);
      docs.set(name, {
        name,
        fields: nextFields,
        createTime: existing?.createTime ?? nowIso,
        updateTime: nowIso,
      });
      return transformResults.length > 0
        ? { updateTime: nowIso, transformResults }
        : { updateTime: nowIso };
    }

    if (write.transform?.document && Array.isArray(write.transform.fieldTransforms)) {
      const name = write.transform.document;
      const existing = docs.get(name);
      const nextFields = existing ? deepClone(existing.fields) : {};
      const transformResults = applyFieldTransforms(
        nextFields,
        write.transform.fieldTransforms,
        nowIso
      );
      docs.set(name, {
        name,
        fields: nextFields,
        createTime: existing?.createTime ?? nowIso,
        updateTime: nowIso,
      });
      return transformResults.length > 0
        ? { updateTime: nowIso, transformResults }
        : { updateTime: nowIso };
    }

    return { updateTime: nowIso };
  };

  const queryCollectionDocs = (parent: string, collectionId: string): MockFirestoreDocument[] => {
    const prefix = `${parent.replace(/\/+$/, '')}/${collectionId}/`;
    const matched: MockFirestoreDocument[] = [];
    for (const [docName, docValue] of docs.entries()) {
      if (!docName.startsWith(prefix)) continue;
      const remainder = docName.slice(prefix.length);
      if (!remainder || remainder.includes('/')) continue;
      matched.push(deepClone(docValue));
    }
    return matched;
  };

  const processWebChannelPayload = (session: WebChannelSession, rawMessage: unknown): void => {
    if (!rawMessage || typeof rawMessage !== 'object') return;
    const msg = rawMessage as Record<string, unknown>;
    const nowIso = new Date().toISOString();

    if (session.kind === 'Listen') {
      if (msg.addTarget && typeof msg.addTarget === 'object') {
        const addTarget = msg.addTarget as {
          targetId?: number;
          documents?: { documents?: string[] };
          query?: {
            parent?: string;
            structuredQuery?: {
              from?: Array<{ collectionId?: string }>;
              limit?: number | { value?: number };
            };
          };
        };
        const targetId = typeof addTarget.targetId === 'number' ? addTarget.targetId : 2;
        enqueueSessionData(session, {
          targetChange: {
            targetChangeType: 'ADD',
            targetIds: [targetId],
          },
        });

        let matchedDocs: MockFirestoreDocument[] = [];
        if (Array.isArray(addTarget.documents?.documents)) {
          for (const docName of addTarget.documents.documents) {
            const found = docs.get(docName);
            if (found) matchedDocs.push(deepClone(found));
          }
        } else if (addTarget.query?.parent && addTarget.query.structuredQuery?.from?.[0]?.collectionId) {
          matchedDocs = queryCollectionDocs(
            addTarget.query.parent,
            addTarget.query.structuredQuery.from[0].collectionId
          );
          const rawLimit = addTarget.query.structuredQuery.limit;
          const limitNum =
            typeof rawLimit === 'number'
              ? rawLimit
              : rawLimit && typeof rawLimit.value === 'number'
                ? rawLimit.value
                : null;
          if (limitNum !== null && limitNum >= 0) {
            matchedDocs = matchedDocs.slice(0, limitNum);
          }
        }

        for (const matchedDoc of matchedDocs) {
          enqueueSessionData(session, {
            documentChange: {
              document: matchedDoc,
              targetIds: [targetId],
            },
          });
        }

        const currentResume = toBase64(`rt-current-${++tokenSeq}`);
        enqueueSessionData(session, {
          targetChange: {
            targetChangeType: 'CURRENT',
            targetIds: [targetId],
            resumeToken: currentResume,
            readTime: nowIso,
          },
        });
        enqueueSessionData(session, {
          targetChange: {
            resumeToken: toBase64(`rt-sync-${++tokenSeq}`),
            readTime: nowIso,
          },
        });
        return;
      }

      if (typeof msg.removeTarget === 'number') {
        enqueueSessionData(session, {
          targetChange: {
            targetChangeType: 'REMOVE',
            targetIds: [msg.removeTarget],
          },
        });
      }
      return;
    }

    // Write stream
    if (Array.isArray(msg.writes)) {
      const writes = msg.writes as FirestoreWritePayload[];
      const writeResults = writes.map((write) => applyWrite(write, nowIso));
      enqueueSessionData(session, {
        streamId: `e2e-write-${session.sid}`,
        streamToken: toBase64(`wt-${++tokenSeq}`),
        writeResults,
        commitTime: nowIso,
      });
    } else {
      // Initial Write handshake message
      enqueueSessionData(session, {
        streamId: `e2e-write-${session.sid}`,
        streamToken: toBase64(`wt-init-${++tokenSeq}`),
      });
    }
  };

  const parseWebChannelFormMessages = (postData: string | null): unknown[] => {
    if (!postData) return [];
    const params = new URLSearchParams(postData);
    const count = Number.parseInt(params.get('count') || '0', 10);
    const parsed: unknown[] = [];
    if (Number.isFinite(count) && count > 0) {
      for (let i = 0; i < count; i += 1) {
        const raw = params.get(`req${i}___data__`);
        if (raw) {
          try {
            parsed.push(JSON.parse(raw));
          } catch {
            // Ignore malformed form chunk
          }
        }
      }
    }
    return parsed;
  };

  const safeFulfill = async (
    route: Route,
    response: Parameters<Route['fulfill']>[0]
  ): Promise<void> => {
    try {
      await route.fulfill(response);
    } catch {
      // Route may already be aborted when a page navigates or closes during teardown
    }
  };

  await page.route('**/*firestore.googleapis.com/**', async (route: Route) => {
    requestCount += 1;

    if (activeStatus >= 400) {
      deniedCount += 1;
      await safeFulfill(route, {
        status: activeStatus,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: activeStatus,
            message: 'Missing or insufficient permissions (isolated E2E mock).',
            status: 'PERMISSION_DENIED',
          },
        }),
      });
      return;
    }

    const req = route.request();
    const urlStr = req.url();
    const url = new URL(urlStr);
    const method = req.method().toUpperCase();
    const nowIso = new Date().toISOString();

    // 1. Firestore WebChannel streaming endpoints (Listen/channel and Write/channel)
    if (url.pathname.includes('/Listen/channel') || url.pathname.includes('/Write/channel')) {
      const kind: 'Listen' | 'Write' = url.pathname.includes('/Write/channel') ? 'Write' : 'Listen';
      const sid = url.searchParams.get('SID');
      const typeParam = url.searchParams.get('TYPE');
      const ridParam = url.searchParams.get('RID');

      if (typeParam === 'terminate') {
        if (sid) {
          const existing = sessions.get(sid);
          if (existing) {
            existing.closed = true;
            wakeSession(existing);
            sessions.delete(sid);
          }
        }
        await safeFulfill(route, { status: 200, contentType: 'text/plain', body: '' });
        return;
      }

      // Handshake (POST without SID)
      if (!sid && method === 'POST') {
        const nextId = ++sessionSeq;
        const newSid = `e2e-sid-${kind.toLowerCase()}-${nextId}`;
        const gsessionid = `e2e-gsid-${nextId}`;
        const session: WebChannelSession = {
          sid: newSid,
          gsessionid,
          kind,
          nextAid: 1,
          lastSentAid: 0,
          queue: [],
          processedRids: new Set(ridParam ? [ridParam] : []),
          waiter: null,
          closed: false,
        };
        sessions.set(newSid, session);

        const initMessages = parseWebChannelFormMessages(req.postData());
        for (const msg of initMessages) {
          processWebChannelPayload(session, msg);
        }

        const handshakeFrame = encodeWebChannelFrame([[0, ['c', newSid, '', 8, 45, 30000]]]);
        await safeFulfill(route, {
          status: 200,
          contentType: 'text/plain; charset=utf-8',
          headers: {
            'X-HTTP-Session-Id': gsessionid,
            'Access-Control-Expose-Headers': 'X-HTTP-Session-Id',
          },
          body: handshakeFrame,
        });
        return;
      }

      const session = sid ? sessions.get(sid) : undefined;
      if (!session) {
        await safeFulfill(route, {
          status: 400,
          contentType: 'text/plain',
          body: 'Unknown SID',
        });
        return;
      }

      // Forward channel (POST with SID)
      if (method === 'POST') {
        const isDuplicateRid = Boolean(ridParam && session.processedRids.has(ridParam));
        if (ridParam) {
          session.processedRids.add(ridParam);
        }
        if (!isDuplicateRid) {
          const messages = parseWebChannelFormMessages(req.postData());
          for (const msg of messages) {
            processWebChannelPayload(session, msg);
          }
        }
        await safeFulfill(route, {
          status: 200,
          contentType: 'text/plain; charset=utf-8',
          headers: {
            'X-HTTP-Session-Id': session.gsessionid,
            'Access-Control-Expose-Headers': 'X-HTTP-Session-Id',
          },
          body: encodeWebChannelRaw(JSON.stringify([1, session.lastSentAid, 0])),
        });
        return;
      }

      // Backchannel (GET with SID and RID=rpc)
      if (method === 'GET' && ridParam === 'rpc') {
        if (session.queue.length === 0 && !session.closed && !pageClosed) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              if (session.waiter === finish) {
                session.waiter = null;
              }
              resolve();
            }, 250);
            const finish = () => {
              clearTimeout(timer);
              resolve();
            };
            session.waiter = finish;
          });
        }

        if (session.queue.length > 0) {
          const batch = session.queue.splice(0, session.queue.length);
          session.lastSentAid = batch[batch.length - 1][0];
          await safeFulfill(route, {
            status: 200,
            contentType: 'text/plain; charset=utf-8',
            headers: {
              'X-HTTP-Session-Id': session.gsessionid,
            },
            body: encodeWebChannelFrame(batch),
          });
          return;
        }

        const controlAid = session.nextAid++;
        session.lastSentAid = controlAid;
        const controlOp = session.closed || pageClosed ? 'stop' : 'noop';
        await safeFulfill(route, {
          status: 200,
          contentType: 'text/plain; charset=utf-8',
          headers: {
            'X-HTTP-Session-Id': session.gsessionid,
          },
          body: encodeWebChannelFrame([[controlAid, [controlOp]]]),
        });
        return;
      }

      await safeFulfill(route, { status: 200, contentType: 'text/plain', body: '' });
      return;
    }

    // 2. Firestore REST RPC endpoints (used by runTransaction, getCountFromServer, etc.)
    let jsonBody: Record<string, unknown> = {};
    try {
      const raw = req.postData();
      if (raw) {
        jsonBody = JSON.parse(raw) as Record<string, unknown>;
      }
    } catch {
      jsonBody = {};
    }

    if (url.pathname.endsWith(':beginTransaction')) {
      await safeFulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          transaction: toBase64(`e2e-tx-${++txSeq}`),
        }),
      });
      return;
    }

    if (url.pathname.endsWith(':batchGet')) {
      const requestedDocs = Array.isArray(jsonBody.documents)
        ? (jsonBody.documents as string[])
        : [];
      const results = requestedDocs.map((docName) => {
        const found = docs.get(docName);
        if (found) {
          return { found: deepClone(found), readTime: nowIso };
        }
        return { missing: docName, readTime: nowIso };
      });
      await safeFulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(results),
      });
      return;
    }

    if (url.pathname.endsWith(':commit')) {
      const writes = Array.isArray(jsonBody.writes)
        ? (jsonBody.writes as FirestoreWritePayload[])
        : [];
      const writeResults = writes.map((write) => applyWrite(write, nowIso));
      await safeFulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          writeResults,
          commitTime: nowIso,
        }),
      });
      return;
    }

    if (url.pathname.endsWith(':runQuery')) {
      const parentMatch = url.pathname.match(/\/v1\/(.+):runQuery$/);
      const parent = parentMatch ? parentMatch[1] : '';
      const structuredQuery = jsonBody.structuredQuery as
        | { from?: Array<{ collectionId?: string }>; limit?: number | { value?: number } }
        | undefined;
      const collectionId = structuredQuery?.from?.[0]?.collectionId;
      let matched = parent && collectionId ? queryCollectionDocs(parent, collectionId) : [];
      const rawLimit = structuredQuery?.limit;
      const limitNum =
        typeof rawLimit === 'number'
          ? rawLimit
          : rawLimit && typeof rawLimit.value === 'number'
            ? rawLimit.value
            : null;
      if (limitNum !== null && limitNum >= 0) {
        matched = matched.slice(0, limitNum);
      }
      const responsePayload =
        matched.length > 0
          ? matched.map((document) => ({ document, readTime: nowIso }))
          : [{ readTime: nowIso }];
      await safeFulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(responsePayload),
      });
      return;
    }

    if (url.pathname.endsWith(':runAggregationQuery')) {
      const parentMatch = url.pathname.match(/\/v1\/(.+):runAggregationQuery$/);
      const parent = parentMatch ? parentMatch[1] : '';
      const structuredAggregation = jsonBody.structuredAggregationQuery as
        | {
            structuredQuery?: { from?: Array<{ collectionId?: string }> };
            aggregations?: Array<{ alias?: string }>;
          }
        | undefined;
      const collectionId = structuredAggregation?.structuredQuery?.from?.[0]?.collectionId;
      const alias = structuredAggregation?.aggregations?.[0]?.alias || 'field_0';
      const count = parent && collectionId ? queryCollectionDocs(parent, collectionId).length : 0;
      await safeFulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            result: {
              aggregateFields: {
                [alias]: { integerValue: String(count) },
              },
            },
            readTime: nowIso,
          },
        ]),
      });
      return;
    }

    // Fallback for any other Firestore REST path (never reaches production)
    await safeFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });

  return {
    getDocument(docNameOrSuffix: string) {
      const direct = docs.get(docNameOrSuffix);
      if (direct) return deepClone(direct);
      const normalized = docNameOrSuffix.replace(/^\/+/, '');
      for (const [key, val] of docs.entries()) {
        if (key.endsWith(`/${normalized}`) || key.endsWith(`/documents/${normalized}`)) {
          return deepClone(val);
        }
      }
      return undefined;
    },
    listDocumentNames() {
      return Array.from(docs.keys());
    },
    getRequestCount() {
      return requestCount;
    },
    getDeniedCount() {
      return deniedCount;
    },
    setStatus(status: number) {
      activeStatus = status;
    },
    clear() {
      docs.clear();
    },
  };
}
