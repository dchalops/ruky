import { useRef, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Send, Loader2, ArrowLeft, Clock, User } from 'lucide-react';
import { Link } from 'react-router-dom';

import type { SupportTicket, TicketMessage } from '@/types';
import api from '@/lib/api';
import { cn, formatDateTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// ── Schema ───────────────────────────────────────────────────────────────────

const replySchema = z.object({
  content: z.string().min(1, 'Escriba un mensaje'),
});

type ReplyFormValues = z.infer<typeof replySchema>;

// ── Status config ────────────────────────────────────────────────────────────

const statusConfig: Record<
  SupportTicket['status'],
  { label: string; variant: 'warning' | 'default' | 'secondary' }
> = {
  OPEN: { label: 'Abierto', variant: 'warning' },
  IN_REVIEW: { label: 'En revisión', variant: 'default' },
  CLOSED: { label: 'Cerrado', variant: 'secondary' },
};

const priorityConfig: Record<
  SupportTicket['priority'],
  { label: string; className: string }
> = {
  LOW: { label: 'Baja', className: 'bg-gray-100 text-gray-700' },
  MEDIUM: { label: 'Media', className: 'bg-blue-100 text-blue-700' },
  HIGH: { label: 'Alta', className: 'bg-orange-100 text-orange-700' },
  URGENT: { label: 'Urgente', className: 'bg-red-100 text-red-700' },
};

// ── Page ─────────────────────────────────────────────────────────────────────

export function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // ── Queries ──────────────────────────────────────────────────────────────

  const { data: ticket, isLoading: ticketLoading } = useQuery({
    queryKey: ['support', 'tickets', id],
    queryFn: async () => {
      const { data } = await api.get<SupportTicket>(`/support/tickets/${id}`);
      return data;
    },
    enabled: !!id,
  });

  const { data: messages, isLoading: messagesLoading } = useQuery({
    queryKey: ['support', 'tickets', id, 'messages'],
    queryFn: async () => {
      const { data } = await api.get<TicketMessage[]>(
        `/support/tickets/${id}/messages`,
      );
      return data;
    },
    enabled: !!id,
    refetchInterval: 10_000,
  });

  // ── Mutations ────────────────────────────────────────────────────────────

  const sendMessage = useMutation({
    mutationFn: async (values: ReplyFormValues) => {
      const { data } = await api.post<TicketMessage>(
        `/support/tickets/${id}/messages`,
        values,
      );
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['support', 'tickets', id, 'messages'],
      });
      form.reset();
    },
  });

  const changeStatus = useMutation({
    mutationFn: async (status: SupportTicket['status']) => {
      await api.patch(`/support/tickets/${id}`, { status });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['support', 'tickets', id] });
      queryClient.invalidateQueries({ queryKey: ['support', 'tickets'] });
    },
  });

  // ── Form ─────────────────────────────────────────────────────────────────

  const form = useForm<ReplyFormValues>({
    resolver: zodResolver(replySchema),
    defaultValues: { content: '' },
  });

  // Auto-scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ── Loading state ────────────────────────────────────────────────────────

  if (ticketLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        Ticket no encontrado
      </div>
    );
  }

  const sCfg = statusConfig[ticket.status];
  const pCfg = priorityConfig[ticket.priority];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link to="/support" aria-label="Volver a soporte">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold tracking-tight">{ticket.subject}</h1>
          <p className="text-sm text-muted-foreground">
            Ticket #{ticket.id.slice(0, 8)}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* Messages thread */}
        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle className="text-lg">Conversación</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            {/* Message list */}
            <div className="flex-1 space-y-4 overflow-y-auto pr-2" style={{ maxHeight: 480 }}>
              {messagesLoading ? (
                <div className="flex items-center justify-center py-12 text-muted-foreground">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  Cargando mensajes...
                </div>
              ) : !messages || messages.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground">
                  Sin mensajes aún
                </div>
              ) : (
                messages.map((msg) => {
                  const isAdmin = msg.senderRole === 'ADMIN';
                  return (
                    <div
                      key={msg.id}
                      className={cn(
                        'flex',
                        isAdmin ? 'justify-end' : 'justify-start',
                      )}
                    >
                      <div
                        className={cn(
                          'max-w-[75%] rounded-lg px-4 py-3',
                          isAdmin
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted',
                        )}
                      >
                        <div className="mb-1 flex items-center gap-2">
                          <span className="text-xs font-semibold">
                            {msg.senderName}
                          </span>
                          <span
                            className={cn(
                              'text-xs',
                              isAdmin
                                ? 'text-primary-foreground/70'
                                : 'text-muted-foreground',
                            )}
                          >
                            {formatDateTime(msg.createdAt)}
                          </span>
                        </div>
                        <p className="text-sm whitespace-pre-wrap">{msg.content}</p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Reply form */}
            <form
              onSubmit={form.handleSubmit((v) => sendMessage.mutate(v))}
              className="mt-4 flex gap-2 border-t pt-4"
            >
              <Input
                placeholder="Escribir respuesta..."
                {...form.register('content')}
                disabled={sendMessage.isPending || ticket.status === 'CLOSED'}
                className="flex-1"
              />
              <Button
                type="submit"
                disabled={sendMessage.isPending || ticket.status === 'CLOSED'}
                size="icon"
                aria-label="Enviar mensaje"
              >
                {sendMessage.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </form>
            {form.formState.errors.content && (
              <p className="mt-1 text-xs text-destructive">
                {form.formState.errors.content.message}
              </p>
            )}
          </CardContent>
        </Card>

        {/* Info sidebar */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Información</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-2">
                <User className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-xs text-muted-foreground">Usuario</p>
                  <p className="text-sm font-medium">{ticket.userName}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-xs text-muted-foreground">Creado</p>
                  <p className="text-sm font-medium">
                    {formatDateTime(ticket.createdAt)}
                  </p>
                </div>
              </div>

              <div>
                <p className="mb-1 text-xs text-muted-foreground">Estado</p>
                <Badge variant={sCfg.variant}>{sCfg.label}</Badge>
              </div>

              <div>
                <p className="mb-1 text-xs text-muted-foreground">Prioridad</p>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${pCfg.className}`}
                >
                  {pCfg.label}
                </span>
              </div>

              <div>
                <p className="mb-1 text-xs text-muted-foreground">
                  Última actualización
                </p>
                <p className="text-sm">{formatDateTime(ticket.updatedAt)}</p>
              </div>
            </CardContent>
          </Card>

          {/* Change status */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Cambiar estado</CardTitle>
            </CardHeader>
            <CardContent>
              <Select
                value={ticket.status}
                onValueChange={(v) =>
                  changeStatus.mutate(v as SupportTicket['status'])
                }
                disabled={changeStatus.isPending}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="OPEN">Abierto</SelectItem>
                  <SelectItem value="IN_REVIEW">En revisión</SelectItem>
                  <SelectItem value="CLOSED">Cerrado</SelectItem>
                </SelectContent>
              </Select>
              {changeStatus.isPending && (
                <p className="mt-2 text-xs text-muted-foreground">
                  <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
                  Actualizando...
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
