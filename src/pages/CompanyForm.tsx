import { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowLeft, Save, Trash2 } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { Database } from '@/integrations/supabase/types';
import { CURRENCIES } from '@/lib/currencies';

type DashboardLayout = Database['public']['Enums']['dashboard_layout'];

// Libellés génériques : les valeurs (stockées en base) gardent les anciens noms techniques, l'écran ne montre plus de
// nom de société. Les tableaux sur mesure sont retirés du site (#119) : leurs types ne mènent plus qu'à la page « retiré ».
const LAYOUT_OPTIONS: { value: DashboardLayout; label: string }[] = [
  { value: 'default', label: 'Standard' },
  { value: 'cw_partners', label: 'Sur mesure · gestion (retiré)' },
  { value: 'cwp_pl_2025', label: 'Sur mesure · compte de résultat annuel, accès séparé (retiré)' },
  { value: 'bocuse', label: 'Sur mesure · restaurants (retiré)' },
  { value: 'labarile', label: 'Sur mesure · suivi mensuel (retiré)' },
  { value: 'richissime', label: 'Sur mesure · réel et prévisionnel (retiré)' },
  { value: 'nowmade', label: 'Sur mesure · investisseurs (retiré)' },
  { value: 'prime_circle_group', label: 'Sur mesure · groupe, consolidé (retiré)' },
  { value: 'prime_circle', label: 'Sur mesure · groupe, filiale A (retiré)' },
  { value: 'prime_circle_agency', label: 'Sur mesure · groupe, filiale B (retiré)' },
  { value: 'digit', label: 'Sur mesure · groupe, filiale C (retiré)' },
  { value: 'nexus_test', label: 'Sur mesure · holding, essai (retiré)' },
  { value: 'hotel_x', label: 'Sur mesure · hôtellerie (retiré)' },
  { value: 'skalis', label: 'Sur mesure · retraitement économique (retiré)' },
  { value: 'ampfora', label: 'Sur mesure · autre (retiré)' },
  { value: 'lle_education', label: 'Sur mesure · éducation (retiré)' },
];

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c.code, label: c.label }));

export default function CompanyForm() {
  const { id } = useParams();
  const isEditing = id && id !== 'new';
  const navigate = useNavigate();
  const { toast } = useToast();

  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    logo_url: '',
    layout_type: 'default' as DashboardLayout,
    currency: 'EUR',
    fiscal_year_start: 1,
  });

  useEffect(() => {
    if (isEditing) {
      fetchCompany();
    }
  }, [id]);

  const fetchCompany = async () => {
    try {
      const { data, error } = await supabase
        .from('companies')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      if (data) {
        setFormData({
          name: data.name,
          logo_url: data.logo_url || '',
          layout_type: data.layout_type,
          currency: data.currency,
          fiscal_year_start: data.fiscal_year_start,
        });
      }
    } catch (error) {
      console.error('Error fetching company:', error);
      toast({
        title: 'Erreur',
        description: 'Impossible de charger les données du client',
        variant: 'destructive',
      });
      navigate('/');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      if (isEditing) {
        const { error } = await supabase
          .from('companies')
          .update({
            name: formData.name,
            logo_url: formData.logo_url || null,
            layout_type: formData.layout_type,
            currency: formData.currency,
            fiscal_year_start: formData.fiscal_year_start,
          })
          .eq('id', id);

        if (error) throw error;
        toast({ title: 'Client mis à jour avec succès' });
      } else {
        const { error } = await supabase
          .from('companies')
          .insert({
            name: formData.name,
            logo_url: formData.logo_url || null,
            layout_type: formData.layout_type,
            currency: formData.currency,
            fiscal_year_start: formData.fiscal_year_start,
          });

        if (error) throw error;
        toast({ title: 'Client créé avec succès' });
      }

      navigate('/');
    } catch (error) {
      console.error('Error saving company:', error);
      toast({
        title: 'Erreur',
        description: 'Impossible de sauvegarder le client',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!(await askConfirm({
      title: 'Supprimer ce dossier ?',
      description: 'Cette action est irréversible.',
      confirmLabel: 'Supprimer le dossier',
      danger: true,
    }))) {
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase
        .from('companies')
        .delete()
        .eq('id', id);

      if (error) throw error;
      toast({ title: 'Client supprimé' });
      navigate('/');
    } catch (error) {
      console.error('Error deleting company:', error);
      toast({
        title: 'Erreur',
        description: 'Impossible de supprimer le client',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background py-8 px-6">
      <div className="max-w-2xl mx-auto">
        <Button
          variant="ghost"
          onClick={() => navigate('/')}
          className="mb-6"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Retour
        </Button>

        <Card>
          <CardHeader>
            <CardTitle>{isEditing ? 'Modifier le client' : 'Nouveau client'}</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-2">
                <Label htmlFor="name">Nom de l'entreprise *</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Ex. : Société Exemple"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="logo_url">URL du logo</Label>
                <Input
                  id="logo_url"
                  type="url"
                  value={formData.logo_url}
                  onChange={(e) => setFormData({ ...formData, logo_url: e.target.value })}
                  placeholder="https://example.com/logo.png"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="layout_type">Type de dashboard</Label>
                  <Select
                    value={formData.layout_type}
                    onValueChange={(value: DashboardLayout) => setFormData({ ...formData, layout_type: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {LAYOUT_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="currency">Devise</Label>
                  <Select
                    value={formData.currency}
                    onValueChange={(value) => setFormData({ ...formData, currency: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CURRENCY_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="fiscal_year_start">Début de l'année fiscale</Label>
                <Select
                  value={formData.fiscal_year_start.toString()}
                  onValueChange={(value) => setFormData({ ...formData, fiscal_year_start: parseInt(value) })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => (
                      <SelectItem key={month} value={month.toString()}>
                        {new Date(2024, month - 1, 1).toLocaleString('fr-FR', { month: 'long' })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex gap-3 pt-4">
                <Button type="submit" disabled={loading} className="flex-1">
                  <Save className="w-4 h-4 mr-2" />
                  {loading ? 'Sauvegarde...' : 'Sauvegarder'}
                </Button>
                {isEditing && (
                  <Button 
                    type="button" 
                    variant="destructive" 
                    onClick={handleDelete}
                    disabled={loading}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
