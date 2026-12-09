import { Droplet, Phone, ShieldAlert, Star } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { EmergencyContact } from '@/types';

/**
 * "Emergencia": blood type and emergency contacts that the passenger / driver
 * keeps in the app's profile. For the support team during an SOS or incident.
 */
export function EmergencyInfoCard({
  bloodType,
  contacts,
}: {
  bloodType?: string | null;
  contacts?: EmergencyContact[];
}) {
  const list = contacts ?? [];
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldAlert className="h-4 w-4" />
          Emergencia
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex items-center gap-2">
          <Droplet className="h-4 w-4 text-red-600" />
          <span className="text-muted-foreground">Tipo de sangre:</span>
          {bloodType ? (
            <Badge variant="destructive">{bloodType}</Badge>
          ) : (
            <span className="text-muted-foreground">No registrado</span>
          )}
        </div>
        <div>
          <p className="mb-2 text-muted-foreground">Contactos de emergencia</p>
          {list.length === 0 ? (
            <p className="text-muted-foreground">No ha registrado contactos.</p>
          ) : (
            <ul className="space-y-2">
              {list.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium">{c.name}</span>
                  {c.relationship && <span className="text-muted-foreground">({c.relationship})</span>}
                  <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                    <Phone className="h-3 w-3" />
                    {c.phone}
                  </a>
                  {c.isPrimary && (
                    <Badge variant="secondary" className="gap-1">
                      <Star className="h-3 w-3" />
                      Principal
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
