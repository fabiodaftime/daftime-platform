# Restauration au Portugal : caisses et banques

Audit du 22 décembre 2026. Les chiffres de clients sont ceux que les éditeurs publient eux-mêmes : il n'existe pas de part de marché officielle.

## L'essentiel

1. **Un seul fichier ouvre presque toutes les caisses portugaises : le SAF-T.** C'est le fichier des ventes que chaque logiciel de caisse ou de facturation certifié doit savoir produire pour les impôts. La plateforme sait maintenant le lire. Un restaurant sur Zone Soft, XD ou WinRest peut donc être suivi sans attendre d'accord avec l'éditeur.
2. **Vendus est la caisse de restaurant la plus simple à relier en direct** : le client copie une clé, c'est tout. InvoiceXpress marche pareil, mais c'est un logiciel de factures, rarement une caisse de restaurant.
3. **Les plus gros en restauration (WinRest, Zone Soft, XD) n'ont pas d'accès ouvert à tous.** Il faut leur demander.
4. **Côté banques, Enable Banking couvre presque tout le Portugal d'un coup.** Il faut un contrat.
5. **Qonto est au Portugal depuis 2024, pas depuis hier.** La nouveauté est sa licence bancaire. Il n'a pas encore d'IBAN portugais.

## Les caisses

| Logiciel | Taille annoncée | Place en restauration | Accès aux données | Dans la plateforme |
|---|---|---|---|---|
| **WinRest** (Grupo PIE) | [+31 000 entreprises](https://grupopie.com/) | Spécialiste du restaurant | Aucun accès public trouvé | Par dépôt du SAF-T |
| **Zone Soft** | [+30 000 clients, 7 pays](https://www.zonesoft.pt/) | Très présent | [Accès réservé aux partenaires](https://developer.zonesoft.org/) | Par dépôt du SAF-T |
| **XD Software** | [33 000](https://www.xdsoftware.pt/empresa) à [40 000 clients](https://www.xdsoftware.pt/) selon la page, plusieurs pays | Très présent (XD Rest) | Aucun accès public trouvé | Par dépôt du SAF-T |
| **Vendus** (« by Shine ») | Non publiée | [Mode restaurant](https://www.vendus.pt/restaurantes/), petites structures | [Clé en libre-service](https://www.vendus.pt/ajuda/implementar-api-vendus/) | **Connexion directe** |
| **InvoiceXpress** | Non publiée | Faible : surtout prestataires et boutiques | [Clé en libre-service](https://docs.invoicexpress.com/v3.md) | **Connexion directe** |
| **Moloni** | [+40 000 entreprises](https://www.moloni.pt/) | Moyenne : facturation d'abord | [Ouvert, après inscription de Daftime](https://www.moloni.pt/dev/) | Par dépôt du SAF-T |
| **Loyverse** | Non étudiée ici | Cafés, petits restaurants | Jeton en libre-service | Déjà en place |

Sage, PHC et Wintouch passent aussi par le SAF-T.

**Ce que le SAF-T donne** : les ventes hors taxes et la TVA, facture par facture, les remises, les avoirs, les produits vendus et les moyens de paiement.
**Ce qu'il ne donne pas** : les couverts et la part de livraison. Ils se saisissent à part.

## Les banques

| Solution | Ce qu'elle couvre | Ce qu'il faut | Dans la plateforme |
|---|---|---|---|
| **Enable Banking** | [Comptes professionnels](https://enablebanking.com/open-banking-apis?country=PT) de Caixa Geral, Millennium BCP, Santander, novobanco, BPI, Crédito Agrícola, Bankinter, ActivoBank, ABANCA, BBVA, Revolut, N26, Wise, SumUp, Viva… | Un compte Daftime, puis un contrat | **Construit, en attente des accès** |
| **Qonto** | Les comptes Qonto | [Une clé copiée par le client](https://docs.qonto.com/guides/authentication/api-key.md) | **Connexion directe** |
| **Relevé déposé** | Toutes les banques | Rien | Déjà en place |

- **Absents de la liste Enable Banking** : Montepio et EuroBic. Leurs relevés se déposent, comme aujourd'hui.
- **L'accord du client dure 180 jours au plus.** La carte le prévient 14 jours avant.
- **Beaucoup de banques ne donnent [que 90 jours d'historique](https://enablebanking.com/docs/faq/) passé la première heure.** La plateforme lit donc tout dès le retour de la banque et garde ce qu'elle a lu.
- La plupart des banques de la liste sont marquées « bêta » : il faudra vérifier chacune avec un vrai compte.
- **Qonto** : [au Portugal depuis 2024, 750 000 clients dans 8 pays, IBAN portugais espéré au 1er semestre 2027](https://sapo.pt/artigo/qonto-espera-ter-noticias-positivas-sobre-iban-portugues-no-1-semestre-de-2027-6b1bf80d7663c142d72e829c). Qonto ne publie pas son nombre de clients portugais.

## Le reste de l'écosystème (repéré, pas étudié)

- **Terminaux de paiement** : SIBS, REDUNIQ (Unicre), Viva, SumUp. Utile pour recouper caisse, carte et banque.
- **Livraison** : Uber Eats, Glovo, Bolt Food. Leurs relevés se déposent.
- **e-Fatura** (portail des impôts) : piste possible pour les factures d'achat.

## Ce qu'il te reste à faire

| Priorité | Action | Pourquoi |
|---|---|---|
| 1 | Demander à chaque prospect portugais **quel logiciel de caisse et quelle banque** il utilise | C'est la seule vraie mesure de notre marché : elle dira quel éditeur contacter d'abord |
| 2 | Créer le compte **Enable Banking** et demander leurs tarifs | Les essais sur nos propres comptes sont gratuits ; la mise en service demande un contrat, avec un minimum mensuel |
| 3 | Écrire à **Zone Soft**, **XD** et **Grupo PIE** | Pour passer du dépôt mensuel à la connexion directe |
| 4 | Inscrire Daftime chez **Moloni** | Seulement si des prospects l'utilisent |

### Message pour Zone Soft, XD et Grupo PIE

> Assunto: Integração com a vossa solução para restauração
>
> Bom dia,
>
> A Daftime Advisory acompanha a gestão financeira de restaurantes em Portugal. Vários restaurantes que nos contactam utilizam o vosso software.
>
> Gostaríamos de ler, com autorização do cliente e apenas em modo de leitura, as vendas diárias: total sem IVA, IVA, descontos, notas de crédito, produtos e meios de pagamento. O ficheiro SAF-T mensal por API também nos serviria.
>
> Têm uma API ou um programa de parceiros? Quais são as condições e os custos?
>
> Obrigado,
> Fabio, Daftime Advisory

### Message pour Enable Banking (info@enablebanking.com)

> Subject: Business account data in Portugal
>
> Hello,
>
> Daftime Advisory provides financial reporting to restaurants. With each client's consent, we would like to read balances and transactions from their Portuguese business accounts. Read only, no payments.
>
> Could you share your pricing, including any monthly minimum, and the steps and documents needed for production access? We expect to start with a small number of clients in Portugal.
>
> Which Portuguese banks are fully live for business accounts today, and do you plan to add Montepio and EuroBic?
>
> Thank you,
> Fabio, Daftime Advisory

### Une fois le compte Enable Banking créé

1. Déclarer l'adresse de retour `https://www.daftime-advisory-platform.com/connect/enablebanking/callback`.
2. Poser deux secrets dans Supabase : `ENABLEBANKING_APP_ID` et `ENABLEBANKING_PRIVATE_KEY` (le contenu entier du fichier `.pem`).
3. Essayer avec un de nos comptes avant le premier client.

## Ce qui n'est pas encore prouvé

- **Aucune des quatre connexions n'a été essayée avec un vrai compte.** Elles suivent la documentation des éditeurs et passent nos tests sur des données fictives.
- **Le lecteur SAF-T n'a pas encore lu un vrai fichier de restaurant.** Le premier reçu servira de test.
- Le SAF-T couvre toute la société : deux restaurants sous le même numéro fiscal sont additionnés.
- L'emplacement exact de la clé dans InvoiceXpress n'est pas décrit dans leur documentation : à préciser avec le premier client.
