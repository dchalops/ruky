package websocket

import "encoding/json"

// Hub maintains a set of active clients organized by request room.
// All state mutations happen in the Run() goroutine via channels — no mutex needed.
type Hub struct {
	rooms      map[string]map[*Client]bool
	register   chan *Client
	unregister chan *Client
	broadcast  chan broadcastMsg
}

type broadcastMsg struct {
	requestID string
	payload   []byte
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
			room := h.rooms[client.requestID]
			if room == nil {
				room = make(map[*Client]bool)
				h.rooms[client.requestID] = room
			}
			room[client] = true

		case client := <-h.unregister:
			room := h.rooms[client.requestID]
			if room != nil {
				if _, ok := room[client]; ok {
					delete(room, client)
					close(client.send)
					if len(room) == 0 {
						delete(h.rooms, client.requestID)
					}
				}
			}

		case msg := <-h.broadcast:
			room := h.rooms[msg.requestID]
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
						delete(h.rooms, msg.requestID)
					}
				}
			}
		}
	}
}

// Broadcast sends a payload to all clients in a request room.
func (h *Hub) Broadcast(requestID string, payload interface{}) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	h.broadcast <- broadcastMsg{requestID: requestID, payload: data}
}

// Register adds a client to its request room.
func (h *Hub) Register(client *Client) {
	h.register <- client
}

// Unregister removes a client from its request room.
func (h *Hub) Unregister(client *Client) {
	h.unregister <- client
}
