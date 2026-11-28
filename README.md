# NEXUS Aula VR

## Practica 3.3 - Monitoreo remoto de entornos virtuales en tiempo real

Proyecto academico - TecNM Campus Pachuca.

Desarrollado a partir de la practica 3.2.

## Objetivo

Integrar un aula virtual con un dashboard remoto
para registrar aciertos, errores y tiempos
mediante servicios REST y WebSockets seguros.

## Tecnologias

- HTML5, CSS3 y JavaScript
- Bootstrap 5
- Three.js
- WebXR
- Cannon-es
- SketchUp
- Meta Quest 3
- Python y FastAPI
- AWS EC2 y RDS MySQL
- Nginx
- DuckDNS
- Vercel
- GitHub Pages

## Clasificacion de objetos

| Categoria | Codigos | Contenedor |
|---|---|---|
| Esferas | ESF-01 a ESF-05 | 1 |
| Cubos | CUB-01 a CUB-05 | 2 |
| Piramides | PIR-01 a PIR-05 | 3 |
| Prismas hexagonales | HEX-01 a HEX-05 | 4 |

Total: 20 figuras y 4 recipientes.

## Arquitectura prevista

Aula VR -> Vercel -> EC2/FastAPI -> RDS MySQL

Monitor remoto <- WSS <- EC2/Nginx

## Estado

Proyecto en desarrollo.

- [x] Recuperacion del aula virtual.
- [x] Estandarizacion de identificadores.
- [x] Pruebas locales de clasificacion.
- [ ] Infraestructura AWS.
- [ ] Backend FastAPI.
- [ ] Integracion REST.
- [ ] Dashboard remoto.
- [ ] WebSockets seguros.
- [ ] Publicacion y pruebas integrales.

## Autor

Milton Juarez Austria

Ingenieria en Tecnologias de la Informacion
y Comunicaciones.
