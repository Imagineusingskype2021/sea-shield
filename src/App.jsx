import { useCallback, useEffect, useRef, useState } from "react";
import { MapContainer, TileLayer, Polygon, Polyline, Marker, Popup, useMap } from "react-leaflet";
import L from "leaflet";
import { ref, onValue, set, push, remove, onDisconnect, serverTimestamp, query, limitToLast } from "firebase/database";
import { db, ready } from "./firebase";
import { assess, distanceNm, bearingDeg, offsetPosition, toKnots, norm360 } from "./geo";
import { DEFAULT_BOUNDARY, DEMO_BOATS, NEIGHBOR_RADIUS_NM, LOOKAHEAD_MIN, SIM_TIME_SCALE } from "./config";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COLORS = { safe: "#3CC4A8", warning: "#F2B134", outside: "#F0553F" };
const pad3 = (n) => String(Math.round(n) % 360).padStart(3, "0");
const turnText = (a) => `${Math.abs(Math.round(a.turn))}° to ${a.turn > 0 ? "starboard" : "port"} (steer ${pad3(a.course)}°)`;

function boatIcon(b) {
  return L.divIcon({
    className: "boat-icon",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div class="boat ${b.status}" style="--rot:${b.course || 0}deg">
      <svg viewBox="0 0 24 24" width="28" height="28"><path d="M12 2 L20 21 L12 17 L4 21 Z" /></svg>
      <span class="boat-label">${esc(b.name)}</span></div>`,
  });
}

function alertText(a, meId) {
  if (a.boatId === meId) {
    return a.kind === "crossed"
      ? `You have crossed the boundary. Turn ${a.advice ? turnText(a.advice) : "back"} to re-enter.`
      : `Boundary ahead in ${Math.round(a.etaMin)} min. ${a.advice ? "Turn " + turnText(a.advice) + " to stay inside." : "Reverse course."}`;
  }
  if (meId && a.recipients?.[meId] !== undefined) {
    return `${a.boatName} crossed the boundary ${a.recipients[meId]} nm from you. Keep clear.`;
  }
  return a.kind === "crossed" ? `${a.boatName} crossed the boundary.` : `${a.boatName} is about to reach the boundary.`;
}

function MapControls({ boundary, target }) {
  const map = useMap();
  const key = JSON.stringify(boundary);
  useEffect(() => { map.fitBounds(boundary.map((p) => [p.lat, p.lng]), { padding: [40, 40] }); }, [key]); // eslint-disable-line
  useEffect(() => { if (target) map.flyTo([target.lat, target.lng], Math.max(map.getZoom(), 12)); }, [target]); // eslint-disable-line
  return null;
}

export default function App() {
  const [boats, setBoats] = useState({});
  const [boundary, setBoundary] = useState(DEFAULT_BOUNDARY);
  const [boundaryInDb, setBoundaryInDb] = useState(true);
  const [alerts, setAlerts] = useState([]);
  const [toasts, setToasts] = useState([]);
  const [error, setError] = useState("");
  const [me, setMe] = useState(() => JSON.parse(localStorage.getItem("seashield.me") || "null"));
  const [nameInput, setNameInput] = useState("");
  const [sharing, setSharing] = useState(false);
  const [sim, setSim] = useState(false);
  const [autopilot, setAutopilot] = useState(false);
  const [target, setTarget] = useState(null);

  const boatsRef = useRef({});
  const boundaryRef = useRef(DEFAULT_BOUNDARY);
  const meRef = useRef(me);
  const autopilotRef = useRef(false);
  const lastStatus = useRef({});
  const seenAlerts = useRef(null);
  const simBoats = useRef(null);

  useEffect(() => { boatsRef.current = boats; }, [boats]);
  useEffect(() => { boundaryRef.current = boundary; }, [boundary]);
  useEffect(() => { meRef.current = me; }, [me]);
  useEffect(() => { autopilotRef.current = autopilot; }, [autopilot]);

  const addToast = useCallback((a) => {
    const text = alertText(a, meRef.current?.id);
    setToasts((t) => [...t, { id: a.id, text, kind: a.kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== a.id)), 12000);
  }, []);

  // Live subscriptions straight from the browser to Firebase.
  useEffect(() => {
    const unsubs = [];
    ready
      .then(() => {
        unsubs.push(onValue(ref(db, "boats"), (s) => setBoats(s.val() || {}), (e) => setError(e.message)));
        unsubs.push(onValue(ref(db, "boundary"), (s) => {
          const v = s.val();
          setBoundaryInDb(!!v);
          if (v) setBoundary(Object.values(v));
        }));
        unsubs.push(onValue(query(ref(db, "alerts"), limitToLast(30)), (s) => {
          const list = Object.entries(s.val() || {}).map(([id, a]) => ({ id, ...a })).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
          setAlerts(list);
          if (seenAlerts.current === null) { seenAlerts.current = new Set(list.map((a) => a.id)); return; }
          const fresh = list.filter((a) => !seenAlerts.current.has(a.id));
          fresh.forEach((a) => seenAlerts.current.add(a.id));
          const mine = meRef.current?.id;
          fresh.filter((a) => mine && a.recipients?.[mine] !== undefined).forEach(addToast);
        }));
      })
      .catch((e) => setError("Firebase sign-in failed: " + e.message));
    return () => unsubs.forEach((u) => u());
  }, [addToast]);

  // Write a boat's state, and raise an alert when its status gets worse.
  const publish = useCallback(async (boat) => {
    const a = assess(boat, boundaryRef.current);
    await set(ref(db, `boats/${boat.id}`), {
      name: boat.name, lat: boat.lat, lng: boat.lng,
      speed: Math.round(boat.speed * 10) / 10, course: Math.round(boat.course),
      status: a.status, etaMin: a.etaMin ?? null, distToEdgeNm: a.distToEdgeNm ?? null,
      advice: a.advice ?? null, updatedAt: serverTimestamp(),
    });
    const prev = lastStatus.current[boat.id];
    lastStatus.current[boat.id] = a.status;
    if (a.status === prev || a.status === "safe") return;

    const kind = a.status === "outside" ? "crossed" : "warning";
    const recipients = { [boat.id]: 0 };
    if (kind === "crossed") {
      for (const [id, o] of Object.entries(boatsRef.current)) {
        if (id === boat.id || Date.now() - (o.updatedAt || 0) > 120000) continue;
        const d = distanceNm(boat, o);
        if (d <= NEIGHBOR_RADIUS_NM) recipients[id] = Math.round(d * 10) / 10;
      }
    }
    await push(ref(db, "alerts"), {
      kind, boatId: boat.id, boatName: boat.name, lat: boat.lat, lng: boat.lng,
      etaMin: a.etaMin ?? null, advice: a.advice ?? null, recipients, createdAt: serverTimestamp(),
    });
  }, []);

  // Share this device's GPS as a boat.
  useEffect(() => {
    if (!me || !sharing) return;
    const myRef = ref(db, `boats/${me.id}`);
    onDisconnect(myRef).remove();
    let last = null, course = 0;
    const wid = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude: lat, longitude: lng, speed, heading } = pos.coords;
        let kn = speed != null ? toKnots(speed) : null;
        let hdg = heading != null && !isNaN(heading) ? heading : null;
        if (last) {
          const d = distanceNm(last, { lat, lng }), hrs = (pos.timestamp - last.t) / 3600000;
          if (kn == null && hrs > 0) kn = d / hrs;
          if (hdg == null && d > 0.002) hdg = bearingDeg(last, { lat, lng });
        }
        if (hdg != null) course = hdg;
        last = { lat, lng, t: pos.timestamp };
        publish({ id: me.id, name: me.name, lat, lng, speed: kn ?? 0, course });
      },
      (e) => setError("GPS: " + e.message),
      { enableHighAccuracy: true, maximumAge: 1000 }
    );
    return () => { navigator.geolocation.clearWatch(wid); onDisconnect(myRef).cancel(); remove(myRef); delete lastStatus.current[me.id]; };
  }, [me, sharing, publish]);

  // Demo fleet.
  useEffect(() => {
    if (!sim) return;
    simBoats.current = DEMO_BOATS.map((b) => ({ ...b }));
    const tick = () => simBoats.current.forEach((b) => {
      const a = assess(b, boundaryRef.current);
      if (autopilotRef.current && a.advice) b.course = a.advice.course;
      b.course = norm360(b.course + (Math.random() - 0.5) * 2);
      Object.assign(b, offsetPosition(b, b.course, (b.speed * 2 * SIM_TIME_SCALE) / 3600));
      publish(b);
    });
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      clearInterval(id);
      simBoats.current.forEach((b) => { remove(ref(db, `boats/${b.id}`)); delete lastStatus.current[b.id]; });
      simBoats.current = null;
    };
  }, [sim, publish]);

  const join = () => {
    const name = nameInput.trim();
    if (!name) return;
    const next = { name, id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Math.random().toString(36).slice(2, 6) };
    localStorage.setItem("seashield.me", JSON.stringify(next));
    setMe(next);
  };
  const leave = () => { setSharing(false); localStorage.removeItem("seashield.me"); setMe(null); };

  const list = Object.entries(boats).filter(([, b]) => typeof b.lat === "number").map(([id, b]) => ({ id, ...b }));
  const receiver = boats["seashield-usb-receiver"];
  const feed = [...alerts].reverse().filter((a) => !me || a.recipients?.[me.id] !== undefined).slice(0, 12);

  return (
    <div className="app">
      <div className="toasts" role="alert">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>

      <MapContainer center={[12.87, 74.63]} zoom={10} className="map">
        <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <TileLayer attribution="&copy; OpenSeaMap contributors" url="https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png" />
        <Polygon positions={boundary.map((p) => [p.lat, p.lng])} pathOptions={{ color: "#0F2A3A", weight: 3, dashArray: "10 8", fillOpacity: 0.05 }} />
        <MapControls boundary={boundary} target={target} />
        {list.map((b) => {
          const len = Math.max((b.speed * LOOKAHEAD_MIN) / 60, 0.3);
          const end = offsetPosition(b, b.course, len);
          const fix = b.advice && offsetPosition(b, b.advice.course, len);
          return (
            <span key={b.id}>
              <Polyline positions={[[b.lat, b.lng], [end.lat, end.lng]]} pathOptions={{ color: COLORS[b.status] || COLORS.safe, weight: 3 }} />
              {fix && <Polyline positions={[[b.lat, b.lng], [fix.lat, fix.lng]]} pathOptions={{ color: "#0F2A3A", weight: 3, dashArray: "4 8" }} />}
              <Marker position={[b.lat, b.lng]} icon={boatIcon(b)}>
                <Popup>
                  <strong>{b.name}</strong><br />{b.speed.toFixed(1)} kn, course {pad3(b.course)}°
                  {b.advice && <><br />Turn {turnText(b.advice)}</>}
                </Popup>
              </Marker>
            </span>
          );
        })}
      </MapContainer>

      <aside className="panel">
        <h1>SeaShield</h1>
        {error && <p className="error">{error}</p>}

        <section>
          <h2>USB transceiver</h2>
          {receiver && Number.isFinite(receiver.lat) && Number.isFinite(receiver.lng) ? (
            <>
              <p>Coordinates: {receiver.lat.toFixed(6)}, {receiver.lng.toFixed(6)}</p>
              <p>Speed: {(receiver.speedKmh ?? receiver.speed * 1.852).toFixed(1)} km/h</p>
              <p>Distance to target: {Number.isFinite(receiver.targetDistanceM) ? Math.round(receiver.targetDistanceM) + " m" : "Awaiting reading"}</p>
              <p>Last update: {new Date(receiver.updatedAt).toLocaleTimeString()}</p>
              <button onClick={() => setTarget({lat: receiver.lat, lng: receiver.lng})}>Show on map</button>
            </>
          ) : <p className="muted">Waiting for a receiver GPS fix.</p>}
        </section>

        <section>
          <h2>Your boat</h2>
          {!me ? (
            <div className="row">
              <input value={nameInput} onChange={(e) => setNameInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && join()} placeholder="Boat name" aria-label="Boat name" />
              <button onClick={join}>Join</button>
            </div>
          ) : (
            <div className="row">
              <strong className="grow">{me.name}</strong>
              <button onClick={() => setSharing((s) => !s)}>{sharing ? "Stop sharing GPS" : "Share GPS"}</button>
              <button className="ghost" onClick={leave}>Leave</button>
            </div>
          )}
        </section>

        <section>
          <h2>Demo fleet</h2>
          <div className="row">
            <button onClick={() => setSim((s) => !s)}>{sim ? "Stop demo" : "Start demo"}</button>
            <label className="check"><input type="checkbox" checked={autopilot} onChange={(e) => setAutopilot(e.target.checked)} /> Boats follow advice</label>
          </div>
          {!boundaryInDb && <button className="ghost" onClick={() => set(ref(db, "boundary"), boundary)}>Save boundary to Firebase</button>}
        </section>

        <section>
          <h2>Boats ({list.length})</h2>
          {list.length === 0 && <p className="muted">No boats online. Join and share GPS, or start the demo.</p>}
          <ul className="boats">
            {list.map((b) => (
              <li key={b.id} className={b.status}>
                <button className="boat-row" onClick={() => setTarget({ lat: b.lat, lng: b.lng })}>
                  <span className="name">{b.name}{me?.id === b.id && " (you)"}</span>
                  <span className="nums"><b>{b.speed.toFixed(1)}</b> kn <b>{pad3(b.course)}°</b></span>
                  <span className="state">
                    {b.status === "outside" && "Outside boundary"}
                    {b.status === "warning" && `Boundary in ${Math.round(b.etaMin)} min`}
                    {b.status === "safe" && (b.distToEdgeNm != null ? `Inside, ${b.distToEdgeNm.toFixed(1)} nm to edge` : "Inside boundary")}
                  </span>
                  {b.advice && <span className="advice">Turn {turnText(b.advice)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2>{me ? "Alerts for you" : "Recent alerts"}</h2>
          {feed.length === 0 && <p className="muted">No alerts yet.</p>}
          <ul className="feed">
            {feed.map((a) => (
              <li key={a.id} className={a.kind}>
                <time>{a.createdAt ? new Date(a.createdAt).toLocaleTimeString() : ""}</time>
                {alertText(a, me?.id)}
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </div>
  );
}
