# Plan de démonstration de Chambéry

Le fichier `public/savoie.svg` contient le fond de plan vectoriel. Son affichage fonctionne hors ligne, sans clé, police distante ni service de tuiles. Les repères de démonstration sont approximatifs. Pour se rendre sur un site, utiliser son adresse vérifiée et la commande d’itinéraire.

## Crédits à conserver

Le fond de plan est une adaptation de deux jeux de données de l’Institut national de l’information géographique et forestière (IGN), sous [Licence Ouverte 2.0](https://www.data.gouv.fr/pages/legal/licences/etalab-2-0).

| Source                                                                           | Mise à jour indiquée par data.gouv.fr lors de l’extraction | Éléments repris                                                               |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [IGN · BD CARTO®](https://www.data.gouv.fr/datasets/bd-carto-r-1)                | 6 novembre 2026                                            | Routes, surfaces en eau, cours d’eau, occupation du sol et pistes d’aérodrome |
| [IGN · Courbes de niveau](https://www.data.gouv.fr/datasets/courbes-de-niveau-4) | 17 décembre 2026                                           | Sélection de courbes espacées de 100 mètres d’altitude                        |

Extraction le 18 décembre 2026 depuis le [service WFS de la Géoplateforme](https://data.geopf.fr/wfs/ows?SERVICE=WFS&REQUEST=GetCapabilities&VERSION=2.0.0). Les tracés ont été découpés, regroupés par type, simplifiés et stylisés pour une lecture sur petit écran. Les libellés ont été positionnés manuellement. Ce rendu est conçu pour la démonstration du logiciel et n’engage pas l’IGN.

## Placement des repères

Le SVG a pour `viewBox` la valeur `-100 0 600 350`. La zone centrale de 400 × 350 unités est prolongée de 100 unités de chaque côté. Le nord se trouve en haut. Pour une longitude et une latitude en degrés décimaux WGS 84, le calcul utilisé est le suivant.

```js
const x = 200 + (longitude - 5.91) / 0.000455;
const y = 175 - (latitude - 45.6035) / 0.00039;
```

Cette projection simplifiée convient uniquement à cette vue d’ensemble. Elle ne sert ni à calculer une distance ni à guider un véhicule.
