// v7.5.257 - Stock des livraisons GLS retire par la base, encaissement jamais efface, arret paye en ligne jamais encaisse (migration 062)
// v7.5.256 - Fiche SAV a plusieurs produits ; retour en stock des articles repris decide par le bureau (migration 061)
// v7.5.255 - Achat produit avant la livraison (migration 060) : une seule depense, article pris dans le camion au Livre
// v7.5.254 - Commande rouverte : lien produit, nom et prix gardes ; toutes les commandes chargees (plus de plafond a 1 000)
// v7.5.253 - Fiche commande : bouton « Preuve », dossier de livraison a imprimer (lecture seule)
// v7.5.252 - Tableau de bord : alertes repliees dans un bloc « A traiter », couleurs reduites a un point
// v7.5.250 - Encaissements : dropshipping en gris, plus compte en rupture (comme la page Stock)
// v7.5.249 - Page Stock : barres de stock comme sur Encaissements
// v7.5.248 - Page Stock : alertes en cartes repliees, dropshipping en gris sans alerte
// v7.5.247 - Detail Leboncoin deroulable (enroule par defaut)
// v7.5.246 - Marketplaces en cartes (Leboncoin + a brancher), comme En caisse
// ═══════════════════════════════════════════════════════════════
// MAXICONFORT LIVRAISON PRO - SERVICE WORKER
// v7.5.245 - Caisse generale en trois encarts (retour de Borhen 29/12) : En caisse (especes), Chez le livreur (a deposer), Dehors chez les marketplaces (virement, pas en especes) ; aucun calcul modifie
// v7.5.244 - Caisse generale simplifiee (demande de Borhen 28/12) : deux chiffres seulement, « En caisse » et « Chez le livreur » ; plus de total collecte ; aucun calcul modifie
// v7.5.243 - Commande livree corrigee par l administrateur : l appli le dit et propose de resynchroniser pieces, stock et arret de la tournee (migration 057)
// v7.5.241 - Point de caisse : bouton « J ai rembourse X euros au livreur » quand les depenses depassent les especes (la caisse generale baisse, une seule fois)
// v7.5.239 - Stock d un coup d oeil : libelle sur deux lignes, DIMENSION toujours entiere (retour de Borhen 19/12)
// v7.5.238 - Page Encaissements : graphique « Stock d un coup d oeil » (une barre par produit physique, nombre de pieces au-dessus, reference en bas, rouge = rupture, orange = sous le seuil) ; LECTURE SEULE, aucune ecriture (19/12/2026, demande de Borhen)
// v7.5.237 - SAV Pieces / depannage : nouveau type (pieces a charger, aucune deduction de stock) compte dans le chargement du livreur ; alerte rouge « NOUVEAU A CHARGER » quand le chargement du matin est deja valide et qu un produit/SAV s ajoute ensuite, liste rouvrable sans blocage (19/12/2026, demande de Borhen)
// v7.5.233 - Ordre des tournees : un client « avant midi » (ou toute echeance matinale) n est mis en 1er que si l ordre logique ne tient pas son heure limite avec 30 min de marge (depart au depot jusqu a 10 h) ; plusieurs heures limites comparees ensemble ; Noisy avant Joinville depuis le depot de Noisy ; meme regle pour l ordre automatique du matin (module serveur regenere) (18/12/2026, demande de Borhen, tournee T-199)
// v7.5.232 - Lisibilite seule du bloc « Provenance des pieces » (fiche commande et detail de tournee, administrateur) : chaque piece dans sa carte, provenance en pastille de couleur (vert declaree, bleu prevue, gris decidee plus tard, orange non declaree), cout vert (fige) ou orange (estime), marge verte ou rouge, en-tete de chaque commande avec son numero d arret ; aucun calcul ni texte de donnee modifie (18/12/2026, demande de Borhen)
// v7.5.222 - Caisse generale : une tournee validee compte le montant REELLEMENT remis enregistre a la validation, negatif compris (remboursement au livreur = argent sorti de la caisse) ; avant, un remboursement de 50 EUR affichait 0 EUR au lieu de -50 EUR ; anciennes remises sans montant : calcul inchange (16/12/2026)
// v7.5.221 - Suivi des reports : tournee d origine "Reporte au 14/12" ou "date a fixer", tournee de la nouvelle date "Reporte du 12/12", fiche commande (une ligne par changement de date, qui, quand, nombre de reports), badge "Date a fixer" dans la liste des commandes, alerte rouge du tableau de bord (admin et collaboratrices) avec relance apres 24 h ; trace durable par la migration 050 (NON appliquee), gardee sur l appareil sans elle (15/12/2026)
// v7.5.220 - Fiche commande (administrateur) : pour une commande NON livree, une piece sans provenance affiche « provenance : sera declaree a la livraison » au lieu de « provenance non declaree » ; commande livree et autres provenances inchanges (15/12/2026)
// v7.5.218 - Encart du chiffre d affaires de la page Commandes (administrateur) reductible : bouton fleche, FERME par defaut, etat memorise sur l appareil, chiffres et filtres inchanges (15/12/2026)
// v7.5.217 - Caisse depuis le 14/12/2026 (date de depart, solde d ouverture 0, avant = archive consultable, rien supprime) ; achat automatique deduit de la caisse du livreur pour le montant reellement paye (migration 048) ; achat fournisseur saisi par le livreur pre-rempli au montant HT reellement paye (TTC en information, migration 049) ; anciennes depenses au TTC signalees et regularisables, correction par une nouvelle fonction (048), dates de caisse impossibles refusees ; especes sans tournee datees par la livraison effective, solde negatif affiche en rouge, regularisation au montant saisi d apres le ticket, paiement du livreur signale par un marqueur explicite (049) (15/12/2026)
// v7.5.216 - Benefice GLS, correctif court (migration 047, ex-046) : raisons du benefice PARTIEL affichees, lignes GLS marquees (secours ou reprise, cout relu, cycle incertain) (15/12/2026)
// v7.5.215 - Livre refuse apres 15 minutes sans lecture du reglage du livreur simplifie : reglage relu au clic et au retour sur l application (08/12/2026)
// v7.5.214 - Fiches masquees (inactives dans la base) retirees de l ecran Stock et des nouvelles commandes, commandes deja prises inchangees (07/12/2026)
// v7.5.213 - Encaissements simple (benefice net du jour, un bloc par livreur : je lui dois / il me doit / il manque, J ai recu l argent ; detail replie), GLS dans le benefice (migration 045), commandes du site sans correspondance sure a regulariser, clotures non confirmees relancees
// v7.5.212 - Livreur simplifie (migration 044, interrupteur eteint par defaut) : provenance et achat declares par la base au livre, plus de pieces a declarer pour le livreur, liste du matin en tete de tournee, benefice du jour (administrateur) en tete des Encaissements, depenses automatiques marquees, avertissement achat manuel et automatique
// v7.5.211 - Correctif urgent charge de la base (incident du 27/11 18h40) : lectures lourdes uniques et gardees 60 s (compteurs du mois, tableau de bord, chargement complet), evenements temps reel regroupes (5 s), attente croissante apres erreur 5xx ou delai depasse (10 s, 30 s, 60 s, 5 min), aucune lecture onglet cache
// v7.5.210 - Dropshipping 040 et 041 (avis chatgpt-review et revue native P2 sur a1d9e57) : recredit d une commande encore livree jamais deduite refuse (statut verifie avant la deduction), derogation motivee de l administrateur pour une unite tampon reprise du camion dont le lot s est epuise apres la confirmation (27/11/2026)
// v7.5.209 - Dropshipping 041 et 040 (avis chatgpt-review et revue native P2 sur 3fefbc9) : suppression d une commande deduite par une ancienne version signalee au bureau (recredit manuel requis, produits listes, journal), confirmation du chargement retenue tant qu une ligne du chargement n est pas enregistree, unites tampon gardees dans le camion comptees dans les controles des lots (27/11/2026)
// v7.5.208 - Dropshipping 041 (regle des 10 retours : relecture complete et correction groupee ; revue native P2 sur bac211e) : unite gardee dans le camion rattachee a SA ligne de chargement (indice de ligne envoye par l appli, plafond de la quantite chargee : plus d unite fictive pour une ligne jamais cochee), unite reservee une fois jamais refermee par sa commande d origine, unite du stock tampon gardee qui sort de son lot, garde du stock du camion contre les ecritures directes, ligne du chargement tardive fermee, achat paye libere a l annulation apres livraison, piece repetee refusee a la confirmation (27/11/2026)
// v7.5.207 - Dropshipping 041 et 040 (revue native P2 sur c22dacd, avis chatgpt-review sur 6775bbc) : lignes du chargement reconciliees a la livraison (article livre jamais repropose dans le camion, unites non livrees gardees ; la signature les retire aussi), anciennes lignes locales sc_ reprises avec un uuid neuf et envoyees une seule fois, cle de mouvement de stock reutilisee avec un autre type ou une autre quantite refusee (27/11/2026)
// v7.5.206 - Dropshipping 041 (avis chatgpt-review sur efe0409 et cfbf0fa, revue native P2 sur cfbf0fa) : stock du camion enregistre avec un uuid (la table reelle refusait les identifiants sc_ : stock camion casse en production, repare), commande anterieure pas encore livree soumise au decoupage, recredit d une livraison confirmee jamais deduite rouvre les pieces, annulation avant livraison libere les pieces declarees, controle de coherence des versions (27/11/2026)
// v7.5.205 - Dropshipping 041 (avis chatgpt-review et revue native sur b8b7fe0, 5d095d5, 3728fb8) : stock_camion.id en uuid comme dans la vraie base, piece non livree remise a zero a l annulation, reservation par unite du stock du camion, commande concernee jamais decoupee bloquee (derogation admin), etat du module inconnu hors ligne = bloquant, chargement coche par le livreur, stock tampon epuise refuse, banc d integration 038b-041 (27/11/2026)
// v7.5.204 - Fusion de Commandes filtres (9c87ab7, v7.5.200 : PR 27 7f2ed3f controle de coherence ligne par ligne et durees comparees signalees, PR 26 de0ca7b erreur inattendue apres l envoi de la reception = resultat INDETERMINE) dans le dropshipping ; version de la mise en ligne groupee (27/11/2026)
// v7.5.203 - Fusion de Commandes filtres (ae4fcc5, v7.5.200 : tentative de reception gardee, controle de coherence du tableau de bord, champ de date garde avec la periode) dans le dropshipping (27/11/2026)
// v7.5.202 - Dropshipping (revue Codex sur 53c7b59) : CAISSE TTC / MARGE HT (decision de Borhen corrigee), livre refuse par la base tant que les pieces ne sont pas confirmees (derogation admin motivee), deduction apres le succes de la confirmation, decoupage perime refuse, module garde hors ligne, entree de stock tampon rejouee avec la meme cle, recredit vers le lot d origine et cycles de relivraison, bornes explicites (27/11/2026)
// v7.5.201 - Fusion de Commandes filtres (62f910d, PR 24 a 28 corrigees) et de la derniere correction de la PR 29 (8dde6a9, v7.5.199) dans le dropshipping (27/11/2026)
// v7.5.200 - Fusion de la PR 29 (v7.5.198 : recredit et mouvements manuels du stock par la base, migration 040 revisee) dans le dropshipping (v7.5.199, migration 041 : deduction limitee aux pieces Depot posee sur la 040 revisee) + STOCK TAMPON dropshipping (achats d avance en lots au prix HT reel, premier entre premier sorti) + libelle Depot - stock BMS (27/11/2026)
// v7.5.199 - Dropshipping encadre et provenance de chaque piece (migration 041) : 3 pare-feu du livreur (chargement Depot / fournisseur / camion, enlevement paye avec photo du ticket, livraison piece par piece), stock du camion, page admin Dropshipping (bilan du jour, alertes, fournisseurs, prix HT, references activees) ; inclut la fusion de la PR 29 v7.5.197 dans Commandes filtres (refus definitif de la base garde dans la file corrigee) (27/11/2026)
//   [PR 29] v7.5.199 - Derniere correction ciblee de la PR 29 : reprise au demarrage rappelle la deduction deja faite (resultat complet applique avant de retirer la demande), stock initial d'une creation pris en instantane, mouvement differe tant que la creation du produit attend sa sauvegarde (27/11/2026)
// v7.5.198 - Recredit a l'annulation et mouvements manuels du stock faits PAR LA BASE (recrediter_stock_livraison, mouvement_stock_produit, migration 040), resultat complet de la deduction restitue au rejeu, fiches produit envoyees sans le stock (sauf creation), stock_deduit tenu par la base (27/11/2026)
// v7.5.197 - Stock d'une livraison deduit PAR LA BASE (fonction deduire_stock_livraison, migration 040), une seule fois par commande ; demande gardee en file et rejouee sans double effet ; calcul du stock sur le telephone supprime (26/11/2026)
// v7.5.196 - Deductions de stock suivies sur l'appareil (reprises apres fermeture), stock_deduit seulement si tous les produits sont enregistres, PATCH du livreur conditionnel (delta), versions anciennes invalidees apres un succes (26/11/2026)
// v7.5.195 - File : contexte de rejeu en parametre (plus de variable globale), fiche relancee garde sa date, fiche admin rejouee sans ecraser un stock plus recent, rotation des lectures du controle admin (26/11/2026)
// v7.5.194 - File : cle par intention (stock livreur / fiche admin), anciens elements jamais retires sans recapitulatif, fiches refusees versionnees et gardees en memoire, verrou du livre jusqu'aux sauvegardes produit, relecture 10 min (26/11/2026)
// v7.5.193 - Livre protege des releves perimees, rejeu par date et role d'origine, nouveaux ecarts controles, purge apres recapitulatif (26/11/2026)
// v7.5.192 - File : erreurs temporaires rejouees, fiches admin conservees, recapitulatif durable, controle admin par lecture en base (26/11/2026)
// v7.5.191 - Livreur : le « livre » remonte de nouveau (file d'attente sans boucle, stock du livreur par PATCH) (26/11/2026)
//   [pile 24-28] v7.5.200 - Commandes, filtres de dates (revue Codex PR 28 sur 62f910d et c825409) : champ de date (prise / livraison) mis de cote AVEC les bornes pendant une vue JARVIS ; fusion de la PR 27 (v7.5.199 : controle de coherence du tableau de bord ; PR 26 v7.5.198 incluse : tentative de reception gardee sur l'appareil) (27/11/2026)
//   [pile 24-28] v7.5.199 - Tableau de bord + menus (revue Codex PR 27 sur cbf3170) : controle de coherence apres la lecture paginee (nombre exact + derniere mise a jour, relecture si la base a change), chiffres dates « lus a HH:MM » ; fusion de la PR 26 (v7.5.198 : tentative de reception gardee sur l'appareil) (27/11/2026)
//   [pile 24-28] v7.5.198 - Arrivage (revue Codex PR 26 sur cf60684 et 992a943) : tentative de reception gardee sur l'appareil avant l'envoi, restauree au rechargement, verification imposee avant tout nouvel envoi (27/11/2026)
//   [pile 24-28] v7.5.199 - Commandes, filtres de dates : fusion de la PR 27 (v7.5.198 ; PR 26, PR 25 et PR 24 v7.5.195 incluses : validation de la remise recontrolee par la base, arrets figes) (27/11/2026)
//   [pile 24-28] v7.5.198 - Tableau de bord + menus : fusion de la PR 26 (v7.5.197 ; PR 25 v7.5.196 et PR 24 v7.5.195 incluses : validation de la remise recontrolee par la base, arrets figes) (27/11/2026)
//   [pile 24-28] v7.5.197 - Arrivage : fusion de la PR 25 (v7.5.196, PR 24 v7.5.195 incluse : validation de la remise recontrolee par la base, arrets figes) (27/11/2026)
//   [pile 24-28] v7.5.196 - Habillage style D : fusion de la PR 24 (v7.5.195, derniere correction ciblee : validation recontrolee par la base, arrets figes) (27/11/2026)
//   [pile 24-28] v7.5.195 - Caisse (revue Codex PR 24 sur 59f3a26, derniere correction ciblee) : validation de la remise recontrolee par la base apres le verrou (depenses et arrets), arrets d'une tournee validee figes pour la caisse (27/11/2026)
//   [pile 24-28] v7.5.199 - Tableau de bord + menus (revue Codex PR 27 sur cbf3170) : controle de coherence apres la lecture paginee (relecture legere id + updated_at comparee ligne par ligne, relecture si la base a change), durees differentes des periodes comparees signalees, chiffres dates « lus a HH:MM » ; fusion de la PR 26 (v7.5.198 : tentative de reception gardee sur l'appareil) (27/11/2026)
// v7.5.187 - Tableau de bord + menus : fusion de la PR 26 (v7.5.186 ; PR 25 v7.5.185 et PR 24 v7.5.184 incluses : relecture complete du verrou de caisse) (26/11/2026)
// v7.5.186 - Arrivage : fusion de la PR 25 (v7.5.185, PR 24 v7.5.184 incluse : relecture complete du verrou de caisse) (26/11/2026)
// v7.5.185 - Habillage style D : fusion de la PR 24 (v7.5.184, relecture complete du verrou de caisse) (26/11/2026)
// v7.5.184 - Caisse (revue Codex sur 639f2f5, regle des 10 retours) : rattachement des depenses fige par la base, tournees validees protegees, verrou consultatif partage avec la validation de la remise (26/11/2026)
// v7.5.178 - Fusion de la PR 26 (arrivage v7.5.177 : verification sous le verrou de la reception ; style D v7.5.176 : vert de jour lisible ; caisse v7.5.175 : verrou du point de caisse tenu par la base) dans tableau de bord + menus (26/11/2026)
// v7.5.177 - Arrivage (revue Codex sur ce01159) : resultat indetermine verifie par statut_reception_arrivage (meme verrou que la reception : attend une validation encore en cours) ; fusion du style D v7.5.176 et de la caisse v7.5.175 (26/11/2026)
// v7.5.176 - Habillage style D : vert de jour fonce (#1f7a52, texte blanc >= 4,5:1, WCAG AA) pour boutons, notifications de succes, export CSV, "Especes a remettre" ; tests de contraste des paires de jour ; fusion de la caisse v7.5.175 (26/11/2026)
// v7.5.175 - Caisse (revue Codex sur 437ec1e) : verrou du point de caisse valide tenu par la base (migration 038b, declencheur sur depenses), message clair au livreur en cas de refus (26/11/2026)
// v7.5.174 - Fusion des corrections arrivage v7.5.173, habillage v7.5.172 et caisse v7.5.171 dans tableau de bord + menus ; numero en double corrige (fusion ex-v7.5.164 -> v7.5.166) (26/11/2026)
// v7.5.173 - Arrivage : reponse de validation perdue = resultat indetermine, statut et mouvements relus avant toute nouvelle tentative (revue Codex sur 4e04efd) ; fusion de l'habillage v7.5.172 et de la caisse v7.5.171 (26/11/2026)
// v7.5.172 - Habillage style D : texte des montants positifs lisible en mode nuit (var(--sur-vert)) (revue Codex sur a12696a) ; fusion de la caisse v7.5.171 (26/11/2026)
// v7.5.171 - Caisse (revue Codex sur 3c3aa05) : "Deja paye" reserve aux commandes soldees (admin : motif journalise), livraisons terminees != tournee cloturee, verrou du point de caisse valide sur la liste Finance (26/11/2026)
// v7.5.170 - Tableau de bord : modification temps reel sans identifiant = preuve de chargement retiree ; prix de revient relus apres une mise a jour distante du stock (revue Codex sur d0f6efd) (26/11/2026)
// v7.5.166 - Fusion des corrections arrivages v7.5.163 (creation a prix nul = prix a definir, homonyme refuse ; correction de taux refusee sur rupture de continuite) dans tableau de bord + menus (26/11/2026)
// v7.5.164 - Arrivage : verrou de validation garde pendant toute l'operation (navigation bloquee), banc 039 en echec si pglite manque (revue Codex sur 636f873) (26/11/2026)
// v7.5.163 - Produits : creation a prix nul = prix a definir (non vendable), homonyme d'une reference en attente refuse ; arrivage : correction de taux refusee si le revient a change hors historique (26/11/2026)
// v7.5.162 - Fusion des corrections arrivages v7.5.161 (remise globale figee tant qu'une ligne figee est presente) dans tableau de bord + menus (26/11/2026)
// v7.5.161 - Produits non vendables : remise globale figee tant qu'une ligne figee est presente (base, appli, JARVIS) (26/11/2026)
// v7.5.160 - Tableau de bord : suppression recue par le temps reel retiree de la liste locale (sans identifiant : preuve de chargement complet retiree) (26/11/2026)
// v7.5.159 - Fusion des corrections arrivages v7.5.158 (commande ancienne sans lignes rouverte avec sa ligne d'origine) dans tableau de bord + menus (26/11/2026)
// v7.5.158 - Commande ancienne sans lignes rouverte : ligne d'origine reconstruite telle quelle, plus de rapprochement par premier mot (26/11/2026)
// v7.5.157 - Tableau de bord : evenements temps reel recus pendant le chargement complet rejoues sur l'instantane (preuve refusee si ordre indecidable), lecture paginee par cle (id) (26/11/2026)
// v7.5.156 - Fusion des corrections arrivages v7.5.155 (commande sans lignes controlee par son produit principal) dans tableau de bord + menus (26/11/2026)
// v7.5.155 - Produits non vendables : commande sans lignes controlee par son produit principal (base, appli, JARVIS) (26/11/2026)
// v7.5.154 - Tableau de bord : lecture jusqu'a une page vide (plafond de la base), preuve de chargement complet retiree si la synchronisation n'est plus garantie, valeur au revient partielle signalee (26/11/2026)
// v7.5.153 - Fusion des corrections arrivages v7.5.152 (composant introuvable ou inactif = ensemble non vendable, lignes figees au centime) dans tableau de bord + menus (26/11/2026)
// v7.5.152 - Produits non vendables : composant introuvable ou inactif = ensemble non vendable ; lignes figees gardees telles quelles, comparees au centime (26/11/2026)
// v7.5.151 - Tableau de bord : lectures par periode (la periode affichee gagne toujours), champs echappes, plus d'identifiant dans onclick ; fusion des corrections arrivages v7.5.150 (26/11/2026)
// v7.5.150 - Arrivage : stock dans l'empreinte, quantites figees, revients pagines ; lignes figees comme la base ; catalogue WhatsApp complet (26/11/2026)
// v7.5.149 - Tableau de bord : echec de lecture garde l'avertissement (nouvelle tentative differee ou bouton Reessayer), chargement complet prouve par sbLoadAll (26/11/2026)
// v7.5.148 - Fusion des corrections arrivages v7.5.147 (tous les champs d'une ligne, valorisation de l'apercu reverifiee) dans tableau de bord + menus (26/11/2026)
// v7.5.147 - Produits non vendables : tous les champs d'une ligne examines ; arrivage : valorisation de l'apercu reverifiee par la base (26/11/2026)
// v7.5.146 - Tableau de bord : services exclus des alertes de stock (rupture, stock bas) et de la valeur du stock (26/11/2026)
// v7.5.145 - Fusion des corrections arrivages v7.5.144 (identifiant et nom contradictoires, pagination serveur) dans tableau de bord + menus (26/11/2026)
// v7.5.144 - Produits non vendables : identifiant et nom contradictoires refuses, catalogue serveur lu jusqu'a une page vide (26/11/2026)
// v7.5.143 - Tableau de bord + menus, fusion des corrections arrivages v7.5.142 (26/11/2026)
// v7.5.142 - Arrivages : lignes lues par pages, revient calcule par la base, produits non vendables reconnus par nom (26/11/2026)
// v7.5.136 - Habillage style D : tests du selecteur de periode et du mode nuit (revue Codex sur d9c4e2a) (26/11/2026)
// v7.5.135 - Caisse (revue Codex) : Mixte controle, releve encaisse par arret, depenses uniques/figees/journalisees, refus base != coupure (26/11/2026)
// v7.5.127 - JARVIS : vue Commandes filtree par origine (#jarvis=commandes:all:::TikTok%20Shop) (09/11/2026)
// v7.5.126 - JARVIS : vue Commandes filtree par statut (#jarvis=commandes:all:GLS:en-attente) (09/11/2026)
// v7.5.121 - Appareil de confiance : collab connectee 40 jours sur un ordinateur (05/11/2026)
// v7.5.118 - Ancienne offre : produit retire de la liste de choix, historique et stock conserves (09/10/2026)
// v7.5.105 - Rotation APP_SECRET (14/09/2026, Phase 0.5 MAXI BRAIN)
// v7.5.104 - Liste Commandes : colonne Livreur affiche "GLS" pour les commandes expediees
// ═══════════════════════════════════════════════════════════════

const CACHE_VERSION = 'maxiconfort-v7-5-257';
const CACHE_NAME = `maxiconfort-cache-${CACHE_VERSION}`;

// Ressources mises en cache au démarrage (assets statiques)
const STATIC_ASSETS = [
  '/maxiconfort-v7.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-180.png',
  '/favicon.png'
];

// Domaines à NE PAS mettre en cache (toujours requête réseau)
const NETWORK_ONLY_DOMAINS = [
  'supabase.co',
  'supabase.io',
  'sendinblue.com',
  'brevo.com',
  'googleapis.com',
  'maps.google.com'
];

// ─────────────────────────────────────────────
// INSTALLATION : mise en cache des assets
// ─────────────────────────────────────────────
self.addEventListener('install', (event) => {
  console.log('[SW] Installation v' + CACHE_VERSION);
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => {
        console.log('[SW] Mise en cache des assets statiques');
        return cache.addAll(STATIC_ASSETS);
      })
      .then(() => self.skipWaiting()) // Activation immédiate
      .catch((err) => console.warn('[SW] Erreur cache install:', err))
  );
});

// ─────────────────────────────────────────────
// ACTIVATION : nettoyage des anciens caches
// ─────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  console.log('[SW] Activation v' + CACHE_VERSION);
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key.startsWith('maxiconfort-cache-')) {
            console.log('[SW] Suppression ancien cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim()) // Contrôler les pages ouvertes
  );
});

// ─────────────────────────────────────────────
// FETCH : stratégies de cache
// ─────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Ne pas intercepter les requêtes vers Supabase, Brevo, etc.
  if (NETWORK_ONLY_DOMAINS.some(domain => url.hostname.includes(domain))) {
    return; // Laisser passer la requête normale
  }

  // Stratégie : Network First avec fallback cache
  // (priorité : récupérer la dernière version, mais utiliser le cache si offline)
  if (event.request.method === 'GET') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          // Si succès, mettre en cache une copie pour usage offline
          if (response.ok && response.status === 200 && response.type === 'basic') {
            const responseClone = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, responseClone);
            });
          }
          return response;
        })
        .catch(() => {
          // Réseau échoué → fallback au cache
          console.log('[SW] Offline - fallback cache pour:', url.pathname);
          return caches.match(event.request).then((cached) => {
            if (cached) return cached;
            // Si pas en cache et HTML, retourner la page principale (SPA fallback)
            if (event.request.destination === 'document' || event.request.headers.get('accept')?.includes('text/html')) {
              return caches.match('/maxiconfort-v7.html');
            }
            // Sinon erreur 503
            return new Response('Offline - ressource indisponible', {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'text/plain' }
            });
          });
        })
    );
  }
});

// ─────────────────────────────────────────────
// MESSAGE : communication avec la page
// ─────────────────────────────────────────────
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (event.data && event.data.type === 'CLEAR_CACHE') {
    caches.keys().then((keys) => {
      keys.forEach((key) => caches.delete(key));
    });
  }
  if (event.data && event.data.type === 'GET_VERSION') {
    event.ports[0].postMessage({ version: CACHE_VERSION });
  }
});

// ─────────────────────────────────────────────
// SYNC BACKGROUND : pour futur (synchro offline)
// ─────────────────────────────────────────────
self.addEventListener('sync', (event) => {
  console.log('[SW] Background sync:', event.tag);
  // Réservé pour futur usage (ex: sync queue offline)
});

console.log('[SW] Script chargé - v' + CACHE_VERSION);
