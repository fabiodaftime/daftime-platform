import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

export default function DashboardAmpfora() {
  const navigate = useNavigate();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#FAF7F2' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '10px 20px',
          background: '#FFFFFF',
          borderBottom: '1px solid #E8E0D3',
        }}
      >
        <Button variant="ghost" size="sm" onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate('/'))} style={{ color: '#0A1628' }}>
          <ArrowLeft className="w-4 h-4 mr-2" />
          Retour
        </Button>
        <div style={{ fontWeight: 500, color: '#0A1628', letterSpacing: 3, textTransform: 'uppercase', fontSize: 12, fontFamily: "'Poppins', sans-serif" }}>
          Ampfora Real Estate · Valorisation du portefeuille
        </div>
      </div>
      {/* La valorisation était un fichier public du site (public/dashboards/), lisible sans compte :
          retirée le 7 déc. 2026. Si elle doit revenir, la servir depuis un stockage privé, jamais depuis public/. */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <p style={{ maxWidth: 480, textAlign: 'center', color: '#0A1628', fontSize: 15, lineHeight: 1.6 }}>
          Cette valorisation n'est plus consultable en ligne. Ton conseiller Daftime peut te la transmettre sur demande.
        </p>
      </div>
    </div>
  );
}
