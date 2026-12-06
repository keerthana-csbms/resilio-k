"""Real-time WebSocket connection manager and event dispatcher for RESILIO predictive alerts."""

import json
import logging
from typing import Any, Dict, List, Optional
from fastapi import WebSocket

logger = logging.getLogger("resilio.ws_manager")


class ConnectionManager:
    """
    Maintains active WebSocket connections from Citizen PWAs and Admin Command Centers.
    Handles heartbeat pings and multi-cast broadcasts for AI predictions and zone alerts.
    """

    def __init__(self) -> None:
        self.active_connections: List[WebSocket] = []
        self.user_connections: Dict[str, List[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, user_id: Optional[str] = None) -> None:
        """Accepts and registers incoming WebSocket connection."""
        await websocket.accept()
        self.active_connections.append(websocket)

        if user_id:
            if user_id not in self.user_connections:
                self.user_connections[user_id] = []
            self.user_connections[user_id].append(websocket)

        logger.info(
            "WebSocket connected: total_active=%d, user_id=%s",
            len(self.active_connections),
            user_id,
        )

    def disconnect(self, websocket: WebSocket, user_id: Optional[str] = None) -> None:
        """Removes closed WebSocket from active pools."""
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

        if user_id and user_id in self.user_connections:
            if websocket in self.user_connections[user_id]:
                self.user_connections[user_id].remove(websocket)
            if not self.user_connections[user_id]:
                del self.user_connections[user_id]

        logger.info("WebSocket disconnected: total_active=%d", len(self.active_connections))

    async def send_json(self, websocket: WebSocket, payload: Dict[str, Any]) -> None:
        """Sends JSON message to a single socket."""
        try:
            await websocket.send_text(json.dumps(payload, default=str))
        except Exception as exc:
            logger.warning("Error sending to WebSocket: %s", exc)

    async def broadcast(self, payload: Dict[str, Any]) -> None:
        """Broadcasts payload to all currently connected clients across the platform."""
        if not self.active_connections:
            return

        message_str = json.dumps(payload, default=str)
        dead_connections: List[WebSocket] = []

        for connection in list(self.active_connections):
            try:
                await connection.send_text(message_str)
            except Exception as exc:
                logger.warning("Failed to deliver broadcast to socket, scheduling drop: %s", exc)
                dead_connections.append(connection)

        for dead in dead_connections:
            self.disconnect(dead)

    # --------------------------------------------------------------------------
    # RESILIO PREDICTIVE WEATHER & ALERT BROADCAST HELPERS
    # --------------------------------------------------------------------------

    async def broadcast_weather_prediction(self, zone_data: Dict[str, Any]) -> None:
        """Emitted when AI weather engine escalates or updates flood zone predictions."""
        await self.broadcast({
            "event": "WEATHER_PREDICTION_UPDATED",
            "data": zone_data,
        })

    async def broadcast_zone_alert_dispatched(self, dispatch_data: Dict[str, Any]) -> None:
        """Emitted when an Admin dispatches a RED/ORANGE/YELLOW zone alert to citizens."""
        await self.broadcast({
            "event": "ZONE_ALERT_DISPATCHED",
            "data": dispatch_data,
        })


# Global singleton manager instance
ws_manager = ConnectionManager()
