package websocket

import "encoding/json"

// Hub maintains a set of active clients organized by trip room.
// All state mutations happen in the Run() goroutine via channels — no mutex needed.
type Hub struct {
	rooms      map[string]map[*Client]bool
	register   chan *Client
	unregister chan *Client
	broadcast  chan broadcastMsg
}

type broadcastMsg struct {
	tripID  string
	payload []byte
}

func NewHub() *Hub {
	return &Hub{
		rooms:      make(map[string]map[*Client]bool),
		register:   make(chan *Client),
		unregister: make(chan *Client),
		broadcast:  make(chan broadcastMsg, 256),
	}
}

// Run processes all state changes in a single goroutine.
func (h *Hub) Run() {
	for {
		select {
		case client := <-h.register:
			room := h.rooms[client.tripID]
			if room == nil {
				room = make(map[*Client]bool)
				h.rooms[client.tripID] = room
			}
			room[client] = true

		case client := <-h.unregister:
			room := h.rooms[client.tripID]
			if room != nil {
				if _, ok := room[client]; ok {
					delete(room, client)
					close(client.send)
					if len(room) == 0 {
						delete(h.rooms, client.tripID)
					}
				}
			}

		case msg := <-h.broadcast:
			room := h.rooms[msg.tripID]
			if room == nil {
				continue
			}
			for client := range room {
				select {
				case client.send <- msg.payload:
				default:
					// Client buffer full — drop and unregister
					delete(room, client)
					close(client.send)
					if len(room) == 0 {
						delete(h.rooms, msg.tripID)
					}
				}
			}
		}
	}
}

// Broadcast sends a payload to all clients in a trip room.
func (h *Hub) Broadcast(tripID string, payload interface{}) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	h.broadcast <- broadcastMsg{tripID: tripID, payload: data}
}

// Register adds a client to its trip room.
func (h *Hub) Register(client *Client) {
	h.register <- client
}

// Unregister removes a client from its trip room.
func (h *Hub) Unregister(client *Client) {
	h.unregister <- client
}
