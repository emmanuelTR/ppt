"use client";

import { useEffect, useRef, useState } from "react";

const EMPTY_SESSION = {
  playlist: [],
  songIndex: 0,
  slideIndex: 0,
  isPlaying: false,
  volume: 0.8,
  lastCommand: {
    id: 0,
    action: "init"
  }
};

export function usePresentationSession() {
  const socketRef = useRef(null);
  const [library, setLibrary] = useState(null);
  const [session, setSession] = useState(EMPTY_SESSION);
  const [socketStatus, setSocketStatus] = useState("connecting");

  useEffect(() => {
    let cancelled = false;

    async function loadLibrary() {
      try {
        const response = await fetch("/api/library", {
          cache: "no-store"
        });

        if (!response.ok) {
          throw new Error(`Failed to load library: ${response.status}`);
        }

        const data = await response.json();

        if (!cancelled) {
          setLibrary(data);
        }
      } catch (error) {
        if (!cancelled) {
          console.error(error);
        }
      }
    }

    loadLibrary();
    const intervalId = window.setInterval(loadLibrary, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    let active = true;
    let reconnectId = null;

    function connect() {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);

      socketRef.current = socket;
      setSocketStatus("connecting");

      socket.onopen = () => {
        if (active) {
          setSocketStatus("connected");
        }
      };

      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);

          if (payload.type === "state") {
            setSession(payload.state);
          }
        } catch (error) {
          console.error("Invalid WebSocket payload", error);
        }
      };

      socket.onerror = () => {
        socket.close();
      };

      socket.onclose = () => {
        if (!active) {
          return;
        }

        setSocketStatus("disconnected");
        reconnectId = window.setTimeout(connect, 1500);
      };
    }

    connect();

    return () => {
      active = false;

      if (reconnectId) {
        window.clearTimeout(reconnectId);
      }

      socketRef.current?.close();
    };
  }, []);

  const playlist = library?.playlist ?? session.playlist ?? [];
  const currentSongSlug = playlist[session.songIndex];
  const currentSong = currentSongSlug ? library?.songs?.[currentSongSlug] ?? null : null;

  function sendAction(action, value, extra = {}) {
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      return false;
    }

    socketRef.current.send(
      JSON.stringify({
        action,
        value,
        ...extra
      })
    );

    return true;
  }

  return {
    currentSong,
    library,
    sendAction,
    session,
    socketStatus
  };
}
